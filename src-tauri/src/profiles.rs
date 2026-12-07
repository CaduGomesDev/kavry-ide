//! Connection profiles: metadata in a JSON file in the app data dir,
//! passwords in the OS keychain (never on disk).

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

const KEYRING_SERVICE: &str = "kavry";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub database: String,
    pub user: String,
    /// Production connections block write statements from the UI.
    #[serde(default)]
    pub production: bool,
    /// When false the password is not kept in the keychain.
    #[serde(default = "yes")]
    pub save_password: bool,
    #[serde(default)]
    pub remarks: String,
}

fn yes() -> bool {
    true
}

fn profiles_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("profiles.json"))
}

pub fn load(app: &AppHandle) -> Result<Vec<Profile>, String> {
    let path = profiles_path(app)?;
    if !path.exists() {
        return Ok(vec![]);
    }
    let raw = fs::read_to_string(path).map_err(|e| e.to_string())?;
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}

fn store(app: &AppHandle, profiles: &[Profile]) -> Result<(), String> {
    let raw = serde_json::to_string_pretty(profiles).map_err(|e| e.to_string())?;
    fs::write(profiles_path(app)?, raw).map_err(|e| e.to_string())
}

fn entry(id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, id).map_err(|e| e.to_string())
}

pub fn password(id: &str) -> Result<String, String> {
    match entry(id)?.get_password() {
        Ok(p) => Ok(p),
        Err(keyring::Error::NoEntry) => Ok(String::new()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn list_profiles(app: AppHandle) -> Result<Vec<Profile>, String> {
    load(&app)
}

/// Creates or updates a profile. `password: None` keeps the stored one.
#[tauri::command]
pub fn save_profile(
    app: AppHandle,
    mut profile: Profile,
    password: Option<String>,
) -> Result<Profile, String> {
    if profile.id.is_empty() {
        profile.id = uuid::Uuid::new_v4().to_string();
    }
    if !profile.save_password {
        let _ = entry(&profile.id)?.delete_credential();
    } else if let Some(pw) = password {
        entry(&profile.id)?.set_password(&pw).map_err(|e| e.to_string())?;
    }
    let mut all = load(&app)?;
    match all.iter_mut().find(|p| p.id == profile.id) {
        Some(existing) => *existing = profile.clone(),
        None => all.push(profile.clone()),
    }
    store(&app, &all)?;
    Ok(profile)
}

#[tauri::command]
pub fn delete_profile(app: AppHandle, id: String) -> Result<(), String> {
    let mut all = load(&app)?;
    all.retain(|p| p.id != id);
    store(&app, &all)?;
    let _ = entry(&id)?.delete_credential();
    Ok(())
}
