use gear_life::commands::*;
use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let path = app
                .path()
                .app_data_dir()
                .ok()
                .map(|dir| dir.join("gear-life.sqlite3"));
            app.manage(Database::new(path));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_vehicle_templates,
            create_vehicle,
            get_vehicle,
            list_components,
            get_component_projection,
            get_vehicle_projections,
            record_odometer,
            record_maintenance,
            list_maintenance_history,
            correct_record,
            export_backup
        ])
        .run(tauri::generate_context!())
        .expect("failed to run Gear Life");
}
