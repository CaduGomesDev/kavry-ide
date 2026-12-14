//! Opens web pages in the user's browser.

use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
pub fn open_link(app: AppHandle, url: String) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("Endereço inválido".into());
    }
    // Inside an AppImage the browser would inherit the bundled libraries, and
    // may not start: call the system's xdg-open with the user's environment.
    #[cfg(target_os = "linux")]
    if std::env::var_os("APPDIR").is_some() {
        let mut cmd = std::process::Command::new("xdg-open");
        cmd.arg(&url);
        for (key, value) in crate::child_env::changes() {
            match value {
                Some(v) => cmd.env(key, v),
                None => cmd.env_remove(key),
            };
        }
        let mut child = cmd.spawn().map_err(|e| e.to_string())?;
        std::thread::spawn(move || child.wait());
        return Ok(());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}
