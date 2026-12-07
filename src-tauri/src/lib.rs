mod account;
mod db;
mod mcp;
mod profiles;
mod pty;
mod settings;
mod ssh;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(db::DbState::default())
        .manage(pty::PtyState::default())
        .manage(settings::SettingsState::default())
        .manage(mcp::McpState::default())
        .setup(|app| {
            mcp::start(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            profiles::list_profiles,
            profiles::save_profile,
            profiles::delete_profile,
            db::connect,
            db::test_connection,
            db::disconnect,
            db::list_schemas,
            db::list_tables,
            db::list_columns,
            db::run_query,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            settings::get_settings,
            settings::save_settings,
            account::github_account,
            account::github_logout,
            account::machine_name,
            mcp::mcp_info,
            mcp::mcp_ui_reply,
            mcp::mcp_set_active,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
