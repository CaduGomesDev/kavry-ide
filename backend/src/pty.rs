//! Real terminals (ConPTY on Windows) for running `claude`, `codex`, `gh`
//! or a plain shell inside the app. Output is streamed to the UI as
//! `pty://output/<id>` events; `pty://exit/<id>` fires when it ends.

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct PtyState {
    sessions: Mutex<HashMap<String, Session>>,
}

/// `program` is e.g. "claude", "codex", "gh" or empty for the default shell.
/// `id` comes from the UI, which listens to the events before calling this:
/// a Linux shell prints its prompt at once, and it would be lost otherwise.
#[tauri::command]
pub fn pty_spawn(
    app: AppHandle,
    state: State<'_, PtyState>,
    id: String,
    program: String,
    args: Vec<String>,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let pair = native_pty_system()
        .openpty(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())?;

    let mut cmd = if program.is_empty() {
        CommandBuilder::new_default_prog()
    } else if cfg!(windows) {
        // CLIs installed by npm are .cmd shims: run them through cmd.exe.
        let mut c = CommandBuilder::new("cmd.exe");
        c.arg("/c");
        c.arg(&program);
        c
    } else {
        CommandBuilder::new(&program)
    };
    cmd.args(&args);
    if let Some(dir) = cwd.filter(|d| !d.is_empty()) {
        cmd.cwd(dir);
    }
    for (key, value) in crate::child_env::changes() {
        match value {
            Some(v) => cmd.env(key, v),
            None => cmd.env_remove(key),
        }
    }
    cmd.env("TERM", "xterm-256color");
    // If Kavry itself was launched from a Claude Code session, don't let the
    // agents inherit its session markers (they'd think they are sub-sessions).
    for (key, _) in std::env::vars() {
        if key.starts_with("CLAUDE_CODE_") || key == "CLAUDECODE" {
            cmd.env_remove(key);
        }
    }

    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    let (out_evt, exit_evt) = (format!("pty://output/{id}"), format!("pty://exit/{id}"));
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let _ = app.emit(&out_evt, String::from_utf8_lossy(&buf[..n]).to_string());
                }
            }
        }
        let _ = app.emit(&exit_evt, ());
    });

    state
        .sessions
        .lock()
        .unwrap()
        .insert(id, Session { master: pair.master, writer, child });
    Ok(())
}

#[tauri::command]
pub fn pty_write(state: State<'_, PtyState>, id: String, data: String) -> Result<(), String> {
    let mut sessions = state.sessions.lock().unwrap();
    let s = sessions.get_mut(&id).ok_or("Terminal não encontrado")?;
    s.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(state: State<'_, PtyState>, id: String, cols: u16, rows: u16) -> Result<(), String> {
    let sessions = state.sessions.lock().unwrap();
    let s = sessions.get(&id).ok_or("Terminal não encontrado")?;
    s.master
        .resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_kill(state: State<'_, PtyState>, id: String) -> Result<(), String> {
    if let Some(mut s) = state.sessions.lock().unwrap().remove(&id) {
        let _ = s.child.kill();
    }
    Ok(())
}
