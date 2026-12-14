//! App settings, stored as JSON in the app data dir. Every field has a
//! default, so older or partial files keep loading as fields are added.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Appearance {
    /// "system" | "ocre" | "siena" | "umbra" (older files: "dark" | "light")
    pub theme: String,
    /// Interface zoom in percent.
    pub zoom: u16,
    /// "on" | "system" | "off". "system" follows the OS reduce-motion flag.
    pub motion: String,
    /// Translucent window: the desktop shows through the app.
    pub glass: bool,
    /// Percent of the surface kept opaque while glass is on.
    pub glass_opacity: u8,
    /// Blur what is behind the window (Windows Acrylic; no effect on Linux).
    pub glass_blur: bool,
    pub editor_font_size: u8,
    pub terminal_font_size: u8,
    pub font_family: String,
}

impl Default for Appearance {
    fn default() -> Self {
        Self {
            theme: "umbra".into(),
            zoom: 100,
            motion: "on".into(),
            glass: false,
            glass_opacity: 85,
            glass_blur: true,
            editor_font_size: 14,
            terminal_font_size: 13,
            font_family: "Cascadia Code, Consolas, monospace".into(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct EditorSettings {
    pub max_rows: usize,
    pub query_timeout_secs: u64,
    /// Ask before UPDATE/DELETE without WHERE.
    pub confirm_unsafe_writes: bool,
}

impl Default for EditorSettings {
    fn default() -> Self {
        Self { max_rows: 10_000, query_timeout_secs: 60, confirm_unsafe_writes: true }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct AgentSettings {
    /// Empty means the default command name ("claude", "codex").
    pub claude_command: String,
    pub codex_command: String,
    /// Empty means the system default shell.
    pub shell: String,
    /// Working folder for agent terminals; empty means the user's home.
    pub working_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SecuritySettings {
    pub new_connections_production: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub appearance: Appearance,
    pub editor: EditorSettings,
    pub agents: AgentSettings,
    pub security: SecuritySettings,
}

#[derive(Default)]
pub struct SettingsState(pub Mutex<Option<Settings>>);

fn path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("settings.json"))
}

/// Current settings, read from disk once and cached.
pub fn current(app: &AppHandle, state: &SettingsState) -> Settings {
    let mut cache = state.0.lock().unwrap();
    if cache.is_none() {
        let loaded = path(app)
            .ok()
            .and_then(|p| fs::read_to_string(p).ok())
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();
        *cache = Some(loaded);
    }
    cache.clone().unwrap()
}

#[tauri::command]
pub fn get_settings(app: AppHandle, state: State<'_, SettingsState>) -> Settings {
    current(&app, &state)
}

#[tauri::command]
pub fn save_settings(
    app: AppHandle,
    state: State<'_, SettingsState>,
    settings: Settings,
) -> Result<Settings, String> {
    let raw = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(path(&app)?, raw).map_err(|e| e.to_string())?;
    *state.0.lock().unwrap() = Some(settings.clone());
    Ok(settings)
}

/// Applies or removes the native backdrop behind the (transparent) window.
#[tauri::command]
pub fn set_window_glass(window: tauri::Window, enabled: bool, blur: bool) -> Result<(), String> {
    use tauri::window::{Effect, EffectsBuilder};
    if enabled && blur {
        window
            .set_effects(EffectsBuilder::new().effect(Effect::Acrylic).build())
            .map_err(|e| e.to_string())
    } else {
        window.set_effects(None).map_err(|e| e.to_string())
    }
}
