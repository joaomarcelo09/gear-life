use gear_life::commands::*;
use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let demo = std::env::args().any(|arg| arg == "--demo");
            let path = app.path().app_data_dir().ok().map(|dir| {
                if demo {
                    dir.join("demonstracao").join("gear-life-demo.sqlite3")
                } else {
                    dir.join("gear-life.sqlite3")
                }
            });
            app.manage(Database::with_demo(path, demo));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            environment,
            list_vehicles,
            list_vehicle_templates,
            create_vehicle,
            get_vehicle,
            list_components,
            get_coolant_projection,
            list_coolant_comparisons,
            create_coolant_comparison,
            update_coolant_comparison,
            remove_coolant_comparison,
            get_component_projection,
            get_vehicle_projections,
            declare_baseline,
            set_user_reference,
            clear_user_reference,
            record_odometer,
            tire_assignments,
            tire_rotations,
            record_tire_rotation,
            correct_tire_rotation,
            record_maintenance,
            list_maintenance_history,
            correct_record,
            correction_records,
            export_backup
        ])
        .run(tauri::generate_context!())
        .expect("failed to run Gear Life");
}
