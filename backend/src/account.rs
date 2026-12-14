//! The Kavry account is the user's GitHub identity, as known to the `gh` CLI.
//! Login itself runs `gh auth login --web` in a terminal tab (see the UI);
//! here we only read who is logged in, and log out.

use serde::Serialize;
use std::process::Command;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    login: String,
    name: Option<String>,
    avatar_url: String,
    html_url: String,
    email: Option<String>,
    created_at: Option<String>,
    public_repos: u64,
}

/// `gh` with the user's environment and, on Windows, no console window.
fn gh_command(args: &[&str]) -> Command {
    let mut cmd = Command::new("gh");
    cmd.args(args);
    for (key, value) in crate::child_env::changes() {
        match value {
            Some(v) => cmd.env(key, v),
            None => cmd.env_remove(key),
        };
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn gh(args: &[&str]) -> std::io::Result<std::process::Output> {
    gh_command(args).output()
}

/// `None` when gh is installed but nobody is logged in.
#[tauri::command]
pub async fn github_account() -> Result<Option<Account>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let out = gh(&["api", "user"]).map_err(|_| {
            "GitHub CLI (gh) não encontrado. Instale em https://cli.github.com".to_string()
        })?;
        if !out.status.success() {
            return Ok(None);
        }
        let v: serde_json::Value =
            serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
        Ok(Some(Account {
            login: v["login"].as_str().unwrap_or_default().into(),
            name: v["name"].as_str().map(Into::into),
            avatar_url: v["avatar_url"].as_str().unwrap_or_default().into(),
            html_url: v["html_url"].as_str().unwrap_or_default().into(),
            email: v["email"].as_str().map(Into::into),
            created_at: v["created_at"].as_str().map(Into::into),
            public_repos: v["public_repos"].as_u64().unwrap_or(0),
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn github_logout() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        let out = gh(&["auth", "logout", "--hostname", "github.com"]).map_err(|e| e.to_string())?;
        if out.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Starts `gh auth login --web` in the background and returns the one-time
/// device code gh prints. gh then opens the browser and finishes on its own;
/// the UI polls `github_account` until someone is logged in.
#[tauri::command]
pub async fn github_login() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        use std::io::{BufRead, BufReader, Write};
        use std::process::Stdio;
        let mut cmd = gh_command(&["auth", "login", "--web", "--hostname", "github.com", "--git-protocol", "https"]);
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        let mut child = cmd.spawn().map_err(|_| {
            "GitHub CLI (gh) não encontrado. Instale em https://cli.github.com".to_string()
        })?;
        let mut stdin = child.stdin.take();
        let mut reader = BufReader::new(child.stderr.take().ok_or("sem stderr")?);
        let mut code = None;
        let mut line = String::new();
        while reader.read_line(&mut line).map_err(|e| e.to_string())? > 0 {
            if let Some(i) = line.find("one-time code:") {
                code = Some(line[i + 14..].trim().to_string());
                // gh waits for Enter before opening the browser.
                if let Some(s) = stdin.as_mut() {
                    let _ = s.write_all(b"\n");
                }
                break;
            }
            line.clear();
        }
        // Let gh finish (and drain its output) in the background.
        std::thread::spawn(move || {
            let _ = std::io::copy(&mut reader, &mut std::io::sink());
            drop(stdin);
            let _ = child.wait();
        });
        code.ok_or_else(|| "Não foi possível iniciar o login do GitHub.".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// This computer's name, shown in the account screen.
#[tauri::command]
pub fn machine_name() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        // Shells set HOSTNAME but do not export it, so on Linux ask the kernel.
        .or_else(|_| std::fs::read_to_string("/proc/sys/kernel/hostname").map(|s| s.trim().to_string()))
        .unwrap_or_else(|_| "Este computador".into())
}
