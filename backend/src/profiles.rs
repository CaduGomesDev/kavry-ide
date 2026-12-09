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
    /// Production connections are read-only by default.
    #[serde(default)]
    pub production: bool,
    /// Explicitly allow database writes from the Kavry UI in production.
    #[serde(default)]
    pub allow_production_writes: bool,
    #[serde(default)]
    pub local: bool,
    /// When false the password is not kept in the keychain.
    #[serde(default = "yes")]
    pub save_password: bool,
    #[serde(default)]
    pub remarks: String,
    #[serde(default)]
    pub ssh: crate::ssh::SshConfig,
    /// disable | prefer | require | verify-full (like libpq sslmode).
    #[serde(default = "prefer")]
    pub ssl_mode: String,
}

impl Profile {
    pub fn production_read_only(&self) -> bool {
        self.production && !self.allow_production_writes
    }
}

fn prefer() -> String {
    "prefer".into()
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

/// SSH password or private-key passphrase, stored apart from the DB password.
pub fn ssh_secret(id: &str) -> Result<String, String> {
    password(&format!("{id}#ssh"))
}

/// Saves the SSH server fingerprint seen on first connect (trust on first use).
pub fn pin_host_key(app: &AppHandle, id: &str, fingerprint: &str) -> Result<(), String> {
    let mut all = load(app)?;
    if let Some(p) = all.iter_mut().find(|p| p.id == id) {
        if p.ssh.host_key.is_empty() {
            p.ssh.host_key = fingerprint.to_string();
            store(app, &all)?;
        }
    }
    Ok(())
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
    ssh_secret: Option<String>,
) -> Result<Profile, String> {
    if profile.id.is_empty() {
        profile.id = uuid::Uuid::new_v4().to_string();
    }
    if !profile.save_password {
        let _ = entry(&profile.id)?.delete_credential();
    } else if let Some(pw) = password {
        entry(&profile.id)?.set_password(&pw).map_err(|e| e.to_string())?;
    }
    let ssh_entry = entry(&format!("{}#ssh", profile.id))?;
    if !profile.ssh.enabled || !profile.ssh.save_secret {
        let _ = ssh_entry.delete_credential();
    } else if let Some(s) = ssh_secret {
        ssh_entry.set_password(&s).map_err(|e| e.to_string())?;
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
    let _ = entry(&format!("{id}#ssh"))?.delete_credential();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::Profile;

    #[test]
    fn production_write_access_requires_explicit_opt_in() {
        let mut profile: Profile = serde_json::from_value(serde_json::json!({
            "id": "test", "name": "test", "host": "localhost", "port": 5432,
            "database": "postgres", "user": "postgres", "production": true
        })).unwrap();

        assert!(profile.production_read_only());
        profile.allow_production_writes = true;
        let saved = serde_json::to_value(&profile).unwrap();
        assert_eq!(saved["allowProductionWrites"], true);
        let mut restored: Profile = serde_json::from_value(saved).unwrap();
        assert!(!restored.production_read_only());

        restored.allow_production_writes = false;
        restored.production = false;
        assert!(!restored.production_read_only());
    }
}
