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

fn gh(args: &[&str]) -> std::io::Result<std::process::Output> {
    let mut cmd = Command::new("gh");
    cmd.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.output()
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

/// This computer's name, shown in the account screen.
#[tauri::command]
pub fn machine_name() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "Este computador".into())
}
