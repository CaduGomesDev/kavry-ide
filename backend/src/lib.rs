mod account;
mod backup;
mod child_env;
mod db;
mod design;
mod diagrams;
mod er;
mod files;
mod google;
mod links;
mod mcp;
mod objects;
mod profiles;
mod pty;
mod settings;
mod ssh;
mod tls;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(db::DbState::default())
        .manage(pty::PtyState::default())
        .manage(settings::SettingsState::default())
        .manage(mcp::McpState::default())
        .setup(|app| {
            child_env::warm_up();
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
            db::schema_catalog,
            db::cancel_query,
            objects::list_objects,
            design::table_design,
            er::er_model,
            backup::backup_database,
            backup::restore_database,
            objects::object_ddl,
            files::write_text_file,
            links::open_link,
            files::read_text_file,
            db::run_query,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            settings::get_settings,
            settings::save_settings,
            settings::set_window_glass,
            account::github_account,
            account::github_logout,
            account::github_login,
            account::machine_name,
            google::google_configured,
            google::google_account,
            google::google_login,
            google::google_logout,
            diagrams::diagram_list,
            diagrams::diagram_get,
            diagrams::diagram_save,
            diagrams::diagram_create,
            diagrams::diagram_delete,
            mcp::mcp_info,
            mcp::mcp_ui_reply,
            mcp::mcp_set_active,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
