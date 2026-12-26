use std::path::{Path, PathBuf};
use std::sync::Mutex;

use gear_life_domain::*;
use gear_life_repositories::{BackupError, Repository, StorageError};
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IpcError {
    code: String,
    field: Option<String>,
    message: String,
}

impl From<DomainError> for IpcError {
    fn from(error: DomainError) -> Self {
        Self {
            code: serde_json::to_value(error.code)
                .unwrap()
                .as_str()
                .unwrap()
                .to_owned(),
            field: error.field,
            message: error.message,
        }
    }
}

fn invalid() -> IpcError {
    IpcError {
        code: "INVALID_VALUE".into(),
        field: None,
        message: "Invalid request".into(),
    }
}

fn storage() -> IpcError {
    IpcError {
        code: "STORAGE_ERROR".into(),
        field: None,
        message: "Unable to open or read the local database".into(),
    }
}

fn decode<T: DeserializeOwned>(request: Option<Value>) -> Result<T, IpcError> {
    serde_json::from_value(request.ok_or_else(invalid)?).map_err(|_| invalid())
}

fn today() -> CivilDate {
    CivilDate::parse(&chrono::Local::now().date_naive().to_string())
        .expect("system date must be valid")
}

pub struct Database {
    path: Option<PathBuf>,
    repository: Mutex<Option<Repository>>,
    demo: bool,
}

impl Database {
    pub fn new(path: Option<PathBuf>) -> Self {
        Self::with_demo(path, false)
    }

    pub fn with_demo(path: Option<PathBuf>, demo: bool) -> Self {
        Self {
            path,
            repository: Mutex::new(None),
            demo,
        }
    }

    fn with_repository<T>(
        &self,
        operation: impl FnOnce(&mut Repository) -> Result<T, IpcError>,
    ) -> Result<T, IpcError> {
        let mut repository = self.repository.lock().map_err(|_| storage())?;
        if repository.is_none() {
            let path = self.path.as_ref().ok_or_else(storage)?;
            std::fs::create_dir_all(path.parent().ok_or_else(storage)?).map_err(|_| storage())?;
            let mut opened = Repository::open(path).map_err(|_| storage())?;
            if self.demo {
                opened
                    .import_catalog(include_str!("../../fixtures/demo-v7.json"))
                    .map_err(|_| storage())?;
            }
            *repository = Some(opened);
        }
        operation(repository.as_mut().ok_or_else(storage)?)
    }
}

#[tauri::command]
pub fn list_vehicle_templates(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<ListVehicleTemplatesResponse, IpcError> {
    let _: ListVehicleTemplatesRequest = decode(request)?;
    database.with_repository(|repository| {
        let templates = repository
            .garage_templates(database.demo)
            .map_err(|_| storage())?;
        Ok(ListVehicleTemplatesResponse { templates })
    })
}

fn garage_error(error: StorageError) -> IpcError {
    let (code, field, message) = match error {
        StorageError::NotFound => ("NOT_FOUND", "vehicleId", "Veículo não encontrado"),
        StorageError::RevisionConflict => (
            "REVISION_CONFLICT",
            "expectedRevision",
            "O registro foi alterado. Atualize e tente novamente",
        ),
        StorageError::InvalidAction => ("INVALID_VALUE", "actions", "Ação de manutenção inválida"),
        StorageError::UnsupportedTemplate => ("INVALID_VALUE", "templateId", "Modelo indisponível"),
        StorageError::ChronologyConflict => (
            "CHRONOLOGY_CONFLICT",
            "kilometres",
            "Quilometragem incompatível com outras leituras",
        ),
        _ => return storage(),
    };
    IpcError {
        code: code.into(),
        field: Some(field.into()),
        message: message.into(),
    }
}

#[tauri::command]
pub fn list_vehicles(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<ListVehiclesResponse, IpcError> {
    let _: ListVehiclesRequest = decode(request)?;
    database.with_repository(|r| {
        Ok(ListVehiclesResponse {
            vehicles: r.list_vehicles().map_err(garage_error)?,
        })
    })
}

#[tauri::command]
pub fn create_vehicle(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<CreateVehicleResponse, IpcError> {
    let request: CreateVehicleRequest = decode(request)?;
    request.validate(&today())?;
    database.with_repository(|r| {
        Ok(CreateVehicleResponse {
            vehicle: r
                .create_vehicle(&request, database.demo)
                .map_err(garage_error)?,
        })
    })
}

#[tauri::command]
pub fn get_vehicle(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<GetVehicleResponse, IpcError> {
    let request: GetVehicleRequest = decode(request)?;
    required(&request.vehicle_id.0, "vehicleId")?;
    database.with_repository(|r| {
        Ok(GetVehicleResponse {
            vehicle: r.get_vehicle(&request.vehicle_id.0).map_err(garage_error)?,
        })
    })
}

#[tauri::command]
pub fn list_components(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<ListComponentsResponse, IpcError> {
    let request: ListComponentsRequest = decode(request)?;
    required(&request.vehicle_id.0, "vehicleId")?;
    database.with_repository(|r| {
        Ok(ListComponentsResponse {
            components: r.list_components(&request).map_err(garage_error)?,
        })
    })
}

#[tauri::command]
pub fn environment(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<Value, IpcError> {
    let _: ListVehiclesRequest = decode(request)?;
    Ok(serde_json::json!({"demo": database.demo}))
}

#[tauri::command]
pub fn get_component_projection(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<GetComponentProjectionResponse, IpcError> {
    let request: GetComponentProjectionRequest = decode(request)?;
    required(&request.vehicle_component_id.0, "vehicleComponentId")?;
    let date = request.as_of_date.unwrap_or_else(today);
    database.with_repository(|r| {
        Ok(GetComponentProjectionResponse {
            projection: r
                .component_projection(&request.vehicle_component_id.0, &date)
                .map_err(garage_error)?,
        })
    })
}

#[tauri::command]
pub fn get_vehicle_projections(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<GetVehicleProjectionsResponse, IpcError> {
    let request: GetVehicleProjectionsRequest = decode(request)?;
    required(&request.vehicle_id.0, "vehicleId")?;
    let date = request.as_of_date.unwrap_or_else(today);
    database.with_repository(|r| {
        r.vehicle_projections(&request.vehicle_id.0, &date)
            .map_err(garage_error)
    })
}

#[tauri::command]
pub fn declare_baseline(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<DeclareBaselineResponse, IpcError> {
    let request: DeclareBaselineRequest = decode(request)?;
    required(&request.vehicle_component_id.0, "vehicleComponentId")?;
    if let Some(date) = &request.date {
        validate_not_future(date, &today(), "date")?;
    }
    database.with_repository(|r| {
        Ok(DeclareBaselineResponse {
            baseline: r.declare_baseline(&request).map_err(garage_error)?,
        })
    })
}

#[tauri::command]
pub fn set_user_reference(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<SetUserReferenceResponse, IpcError> {
    let request: SetUserReferenceRequest = decode(request)?;
    required(&request.vehicle_component_id.0, "vehicleComponentId")?;
    database.with_repository(|r| {
        Ok(SetUserReferenceResponse {
            user_reference: r.set_user_reference(&request).map_err(garage_error)?,
        })
    })
}

#[tauri::command]
pub fn clear_user_reference(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<ClearUserReferenceResponse, IpcError> {
    let request: ClearUserReferenceRequest = decode(request)?;
    required(&request.vehicle_component_id.0, "vehicleComponentId")?;
    database.with_repository(|r| {
        r.clear_user_reference(&request.vehicle_component_id.0)
            .map_err(garage_error)?;
        Ok(ClearUserReferenceResponse {})
    })
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct CoolantRequest {
    vehicle_id: String,
    component_id: String,
    as_of_date: Option<CivilDate>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct CoolantMutation {
    vehicle_id: String,
    component_id: String,
    comparison_id: Option<String>,
    revision: Option<u64>,
    reference: Option<CoolantReference>,
    reason: String,
}

#[tauri::command]
pub fn get_coolant_projection(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<CoolantProjection, IpcError> {
    let request: CoolantRequest = decode(request)?;
    database.with_repository(|r| {
        r.coolant_projection(
            &request.vehicle_id,
            &request.component_id,
            &request.as_of_date.unwrap_or_else(today),
        )
        .map_err(garage_error)
    })
}

#[tauri::command]
pub fn list_coolant_comparisons(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<Vec<gear_life_repositories::StoredCoolantComparison>, IpcError> {
    let request: CoolantRequest = decode(request)?;
    database.with_repository(|r| {
        r.coolant_comparisons(&request.vehicle_id, &request.component_id)
            .map_err(garage_error)
    })
}

#[tauri::command]
pub fn create_coolant_comparison(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<gear_life_repositories::StoredCoolantComparison, IpcError> {
    let request: CoolantMutation = decode(request)?;
    let reference = request.reference.ok_or_else(invalid)?;
    if reference.vehicle_component_id.0 != request.component_id {
        return Err(invalid());
    }
    database.with_repository(|r| {
        r.create_coolant_comparison(&request.vehicle_id, reference, &request.reason)
            .map_err(garage_error)
    })
}

#[tauri::command]
pub fn update_coolant_comparison(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<gear_life_repositories::StoredCoolantComparison, IpcError> {
    let request: CoolantMutation = decode(request)?;
    let comparison = request.comparison_id.ok_or_else(invalid)?;
    let revision = request.revision.ok_or_else(invalid)?;
    let reference = request.reference.ok_or_else(invalid)?;
    database.with_repository(|r| {
        r.update_coolant_comparison(
            &request.vehicle_id,
            &request.component_id,
            &comparison,
            revision,
            reference,
            &request.reason,
        )
        .map_err(garage_error)
    })
}

#[tauri::command]
pub fn remove_coolant_comparison(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<(), IpcError> {
    let request: CoolantMutation = decode(request)?;
    let comparison = request.comparison_id.ok_or_else(invalid)?;
    let revision = request.revision.ok_or_else(invalid)?;
    database.with_repository(|r| {
        r.remove_coolant_comparison(
            &request.vehicle_id,
            &request.component_id,
            &comparison,
            revision,
            &request.reason,
        )
        .map_err(garage_error)
    })
}

#[tauri::command]
pub fn record_odometer(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<RecordOdometerResponse, IpcError> {
    let request: RecordOdometerRequest = decode(request)?;
    request.validate(&today())?;
    database.with_repository(|r| {
        let (reading, vehicle) = r.record_odometer(&request).map_err(garage_error)?;
        Ok(RecordOdometerResponse { reading, vehicle })
    })
}
#[tauri::command]
pub fn tire_assignments(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<TireAssignmentState, IpcError> {
    let request: GetVehicleRequest = decode(request)?;
    required(&request.vehicle_id.0, "vehicleId")?;
    database.with_repository(|r| {
        r.tire_assignments(&request.vehicle_id.0)
            .map_err(garage_error)
    })
}

#[tauri::command]
pub fn tire_rotations(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<Vec<TireRotation>, IpcError> {
    let request: GetVehicleRequest = decode(request)?;
    required(&request.vehicle_id.0, "vehicleId")?;
    database.with_repository(|r| {
        r.tire_rotations(&request.vehicle_id.0)
            .map_err(garage_error)
    })
}

#[tauri::command]
pub fn record_tire_rotation(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<TireRotation, IpcError> {
    let request: RecordTireRotationRequest = decode(request)?;
    request.validate(&today())?;
    database.with_repository(|r| r.record_tire_rotation(&request).map_err(garage_error))
}

#[tauri::command]
pub fn correct_tire_rotation(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<TireRotation, IpcError> {
    let request: CorrectTireRotationRequest = decode(request)?;
    request.validate(&today())?;
    database.with_repository(|r| {
        r.correct_tire_rotation(
            &request.rotation_id.0,
            request.expected_rotation_revision,
            &request.replacement,
            &request.reason,
        )
        .map_err(garage_error)
    })
}

#[tauri::command]
pub fn record_maintenance(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<RecordMaintenanceResponse, IpcError> {
    let request: RecordMaintenanceRequest = decode(request)?;
    request.validate(&today())?;
    database.with_repository(|r| r.record_maintenance(&request).map_err(garage_error))
}

#[tauri::command]
pub fn list_maintenance_history(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<ListMaintenanceHistoryResponse, IpcError> {
    let request: ListMaintenanceHistoryRequest = decode(request)?;
    request.validate()?;
    if let Some(id) = &request.component_id {
        required(&id.0, "componentId")?;
    }
    database.with_repository(|r| r.list_maintenance_history(&request).map_err(garage_error))
}
#[tauri::command]
pub fn correct_record(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<CorrectRecordResponse, IpcError> {
    let request: CorrectRecordRequest = decode(request)?;
    request.validate(&today())?;
    database.with_repository(|r| r.correct_record(&request).map_err(garage_error))
}

#[tauri::command]
pub fn correction_records(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<gear_life_repositories::CorrectionRecords, IpcError> {
    let request: GetVehicleRequest = decode(request)?;
    required(&request.vehicle_id.0, "vehicleId")?;
    database.with_repository(|r| {
        r.correction_records(&request.vehicle_id.0)
            .map_err(garage_error)
    })
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BackupRequest {}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResponse {
    destination: String,
    schema_version: u32,
    exported_at: String,
}

fn backup_error(error: BackupError) -> IpcError {
    let (code, message) = match error {
        BackupError::ActiveTransaction => (
            "BACKUP_BUSY",
            "Conclua as alterações pendentes e tente novamente.",
        ),
        BackupError::DestinationExists => (
            "BACKUP_EXISTS",
            "O arquivo já existe. Escolha outro nome ou local.",
        ),
        BackupError::Destination => (
            "BACKUP_DESTINATION",
            "Não foi possível gravar no local escolhido. Verifique o acesso e o espaço disponível.",
        ),
        BackupError::Snapshot => (
            "BACKUP_INVALID",
            "Não foi possível criar ou validar a cópia. Tente novamente.",
        ),
    };
    IpcError {
        code: code.into(),
        field: None,
        message: message.into(),
    }
}

fn picker_error() -> IpcError {
    IpcError {
        code: "BACKUP_PICKER".into(),
        field: None,
        message: "Não foi possível abrir o seletor de arquivos. Verifique o ambiente gráfico e tente novamente.".into(),
    }
}

#[cfg(target_os = "linux")]
fn picker_response(
    response: gtk::ResponseType,
    path: Option<PathBuf>,
) -> Result<Option<PathBuf>, ()> {
    match response {
        gtk::ResponseType::Accept => path.map(Some).ok_or(()),
        gtk::ResponseType::Cancel | gtk::ResponseType::DeleteEvent => Ok(None),
        _ => Err(()),
    }
}

fn resolved_path(path: &Path) -> std::io::Result<PathBuf> {
    if path.exists() {
        return path.canonicalize();
    }
    let parent = path.parent().ok_or(std::io::ErrorKind::NotFound)?;
    let name = path.file_name().ok_or(std::io::ErrorKind::NotFound)?;
    Ok(resolved_path(parent)?.join(name))
}

fn reserve_managed_destinations(database: &Database, destination: &Path) -> Result<(), IpcError> {
    let current = database.path.as_ref().ok_or_else(storage)?;
    let root = if database.demo {
        current.parent().and_then(Path::parent)
    } else {
        current.parent()
    }
    .ok_or_else(storage)?;
    let destination =
        resolved_path(destination).map_err(|_| backup_error(BackupError::Destination))?;
    for managed in [
        root.join("gear-life.sqlite3"),
        root.join("demonstracao/gear-life-demo.sqlite3"),
        current.clone(),
    ] {
        if destination
            == resolved_path(&managed).map_err(|_| backup_error(BackupError::Destination))?
        {
            return Err(IpcError {
                code: "BACKUP_RESERVED".into(),
                field: None,
                message: "Este local é reservado ao banco de dados do aplicativo. Escolha outro nome ou local.".into(),
            });
        }
    }
    Ok(())
}

fn export_selected(
    database: &Database,
    destination: Option<PathBuf>,
) -> Result<Option<BackupResponse>, IpcError> {
    let Some(destination) = destination else {
        return Ok(None);
    };
    reserve_managed_destinations(database, &destination)?;
    let version = database.with_repository(|repository| {
        repository.export_backup(&destination).map_err(backup_error)
    })?;
    Ok(Some(BackupResponse {
        destination: destination.to_string_lossy().into_owned(),
        schema_version: version,
        exported_at: chrono::Utc::now().to_rfc3339(),
    }))
}

#[cfg(target_os = "linux")]
fn backup_dialog_bounds(x: i32, y: i32, width: i32, height: i32) -> Option<(i32, i32, i32, i32)> {
    if width <= 0 || height <= 0 {
        return None;
    }
    let dialog_width = 800.min((width - 32).max(1));
    let dialog_height = 600.min((height - 32).max(1));
    Some((
        x.saturating_add((width - dialog_width) / 2),
        y.saturating_add((height - dialog_height) / 2),
        dialog_width,
        dialog_height,
    ))
}

#[cfg(target_os = "linux")]
async fn select_backup_destination<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Option<PathBuf>, IpcError> {
    use gtk::prelude::*;
    let (sender, receiver) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let dialog = gtk::FileChooserDialog::with_buttons(
            Some("Exportar cópia local"),
            None::<&gtk::Window>,
            gtk::FileChooserAction::Save,
            &[
                ("Cancelar", gtk::ResponseType::Cancel),
                ("Salvar", gtk::ResponseType::Accept),
            ],
        );
        dialog.set_default_size(800, 600);
        dialog.set_position(gtk::WindowPosition::Center);
        dialog.set_current_name("gear-life-backup.sqlite3");
        dialog.connect_map(|dialog| {
            let dialog = dialog.downgrade();
            gtk::glib::idle_add_local_once(move || {
                let Some(dialog) = dialog.upgrade() else {
                    return;
                };
                let display = dialog.display();
                let monitor = dialog
                    .window()
                    .and_then(|window| display.monitor_at_window(&window))
                    .or_else(|| display.primary_monitor());
                if let Some(bounds) = monitor.and_then(|monitor| {
                    let area = monitor.workarea();
                    backup_dialog_bounds(area.x(), area.y(), area.width(), area.height())
                }) {
                    dialog.resize(bounds.2, bounds.3);
                    dialog.move_(bounds.0, bounds.1);
                } else {
                    dialog.resize(800, 600);
                }
            });
        });
        dialog.connect_response(move |dialog, response| {
            let result = picker_response(response, dialog.filename());
            let _ = sender.send(result);
            unsafe { dialog.destroy() };
        });
        dialog.show_all();
    })
    .map_err(|_| picker_error())?;
    tauri::async_runtime::spawn_blocking(move || receiver.recv())
        .await
        .map_err(|_| picker_error())?
        .map_err(|_| picker_error())?
        .map_err(|_| picker_error())
}

#[cfg(not(target_os = "linux"))]
async fn select_backup_destination<R: tauri::Runtime>(
    _app: tauri::AppHandle<R>,
) -> Result<Option<PathBuf>, IpcError> {
    tauri::async_runtime::spawn_blocking(|| {
        rfd::FileDialog::new()
            .set_title("Exportar cópia local")
            .set_file_name("gear-life-backup.sqlite3")
            .save_file()
    })
    .await
    .map_err(|_| picker_error())
}

#[tauri::command]
pub async fn export_backup<R: tauri::Runtime>(
    request: Option<Value>,
    app: tauri::AppHandle<R>,
    database: tauri::State<'_, Database>,
) -> Result<Option<BackupResponse>, IpcError> {
    let _: BackupRequest = decode(request)?;
    let destination = select_backup_destination(app).await?;
    export_selected(&database, destination)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[cfg(target_os = "linux")]
    #[test]
    fn backup_dialog_fits_available_work_area() {
        assert_eq!(
            backup_dialog_bounds(0, 0, 1024, 720),
            Some((112, 60, 800, 600))
        );
        assert_eq!(
            backup_dialog_bounds(-800, 30, 640, 480),
            Some((-784, 46, 608, 448))
        );
        assert_eq!(backup_dialog_bounds(0, 0, 20, 20), Some((9, 9, 1, 1)));
        assert_eq!(backup_dialog_bounds(0, 0, 0, 720), None);
        assert_eq!(backup_dialog_bounds(0, 0, 1024, -1), None);
    }

    #[test]
    fn managed_destinations_are_reserved_in_both_modes() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let production = root.join("gear-life.sqlite3");
        let demo = root.join("demonstracao/gear-life-demo.sqlite3");
        let database = Database::with_demo(Some(production.clone()), false);
        assert_eq!(
            export_selected(&database, Some(demo.clone()))
                .err()
                .unwrap()
                .code,
            "BACKUP_RESERVED"
        );
        assert!(!root.join("demonstracao").exists());
        std::fs::create_dir(root.join("demonstracao")).unwrap();
        for (path, is_demo) in [(&production, false), (&demo, true)] {
            let database = Database::with_demo(Some(path.clone()), is_demo);
            for destination in [&production, &demo] {
                assert_eq!(
                    export_selected(&database, Some(destination.clone()))
                        .err()
                        .unwrap()
                        .code,
                    "BACKUP_RESERVED"
                );
                assert!(!destination.exists());
            }
            #[cfg(unix)]
            {
                let alias = root.join("alias");
                if !alias.exists() {
                    std::os::unix::fs::symlink(root, &alias).unwrap();
                }
                for destination in [
                    alias.join("gear-life.sqlite3"),
                    alias.join("demonstracao/gear-life-demo.sqlite3"),
                ] {
                    assert_eq!(
                        export_selected(&database, Some(destination))
                            .err()
                            .unwrap()
                            .code,
                        "BACKUP_RESERVED"
                    );
                }
                let demo_alias = root.join("demo-alias");
                if !demo_alias.exists() {
                    std::os::unix::fs::symlink(root.join("demonstracao"), &demo_alias).unwrap();
                }
                assert_eq!(
                    export_selected(&database, Some(demo_alias.join("gear-life-demo.sqlite3")))
                        .err()
                        .unwrap()
                        .code,
                    "BACKUP_RESERVED"
                );
            }
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn picker_distinguishes_cancellation_and_failure() {
        assert_eq!(picker_response(gtk::ResponseType::Cancel, None), Ok(None));
        assert_eq!(
            picker_response(gtk::ResponseType::DeleteEvent, None),
            Ok(None)
        );
        assert!(picker_response(gtk::ResponseType::None, None).is_err());
        assert!(picker_response(gtk::ResponseType::Accept, None).is_err());
        assert_eq!(picker_error().code, "BACKUP_PICKER");
        let path = PathBuf::from("backup.sqlite3");
        assert_eq!(
            picker_response(gtk::ResponseType::Accept, Some(path.clone())),
            Ok(Some(path))
        );
    }

    fn error_fixtures() -> Value {
        serde_json::from_str(include_str!("fixtures/errors.json")).unwrap()
    }

    #[test]
    fn error_serialization_matches_shared_fixtures() {
        let fixtures = error_fixtures();
        assert_eq!(
            serde_json::to_value(invalid()).unwrap(),
            fixtures["invalid"]
        );
        assert_eq!(
            serde_json::to_value(storage()).unwrap(),
            fixtures["storage"]
        );
    }

    #[test]
    fn malformed_envelopes_return_structured_errors_for_every_command() {
        let app = tauri::test::mock_builder()
            .manage(Database::new(None))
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
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let commands = [
            "environment",
            "list_vehicles",
            "list_vehicle_templates",
            "create_vehicle",
            "get_vehicle",
            "list_components",
            "get_coolant_projection",
            "list_coolant_comparisons",
            "create_coolant_comparison",
            "update_coolant_comparison",
            "remove_coolant_comparison",
            "get_component_projection",
            "get_vehicle_projections",
            "declare_baseline",
            "set_user_reference",
            "clear_user_reference",
            "record_odometer",
            "tire_assignments",
            "tire_rotations",
            "record_tire_rotation",
            "correct_tire_rotation",
            "record_maintenance",
            "list_maintenance_history",
            "correct_record",
            "correction_records",
            "export_backup",
        ];
        for command in commands {
            for body in [
                json!({}),
                json!({"request": null}),
                json!({"request": "invalid"}),
            ] {
                let result = tauri::test::get_ipc_response(
                    &webview,
                    tauri::webview::InvokeRequest {
                        cmd: command.into(),
                        callback: tauri::ipc::CallbackFn(0),
                        error: tauri::ipc::CallbackFn(1),
                        url: "tauri://localhost".parse().unwrap(),
                        body: tauri::ipc::InvokeBody::Json(body),
                        headers: Default::default(),
                        invoke_key: tauri::test::INVOKE_KEY.to_string(),
                    },
                );
                assert_eq!(
                    result.unwrap_err(),
                    error_fixtures()["invalid"],
                    "{command}"
                );
            }
        }
    }

    #[test]
    fn rotation_command_contract_validates_and_preserves_errors() {
        let value = json!({"rotationId":"rotation", "expectedRotationRevision":0, "reason":"correct", "replacement":{
            "vehicleId":"vehicle", "expectedRevision":1, "rotationDate":"2024-01-01", "km":42,
            "before":[{"position":"FL","vehicleComponentId":"a"},{"position":"FR","vehicleComponentId":"b"},{"position":"RL","vehicleComponentId":"c"},{"position":"RR","vehicleComponentId":"d"}],
            "after":[{"position":"FL","vehicleComponentId":"b"},{"position":"FR","vehicleComponentId":"a"},{"position":"RL","vehicleComponentId":"c"},{"position":"RR","vehicleComponentId":"d"}]
        }});
        let parsed: CorrectTireRotationRequest = decode(Some(value.clone())).unwrap();
        assert!(parsed
            .validate(&CivilDate::parse("2024-02-01").unwrap())
            .is_ok());
        assert_eq!(
            serde_json::to_value(parsed).unwrap()["replacement"]["after"],
            value["replacement"]["after"]
        );
        let mut invalid = value;
        invalid["reason"] = json!(" ");
        let parsed: CorrectTireRotationRequest = decode(Some(invalid)).unwrap();
        assert!(parsed
            .validate(&CivilDate::parse("2024-02-01").unwrap())
            .is_err());
        assert_eq!(
            garage_error(StorageError::RevisionConflict).code,
            "REVISION_CONFLICT"
        );
        assert_eq!(garage_error(StorageError::NotFound).code, "NOT_FOUND");
        assert_eq!(
            garage_error(StorageError::ChronologyConflict).code,
            "CHRONOLOGY_CONFLICT"
        );
    }

    #[test]
    fn requests_validate_and_unimplemented_commands_return_safe_errors() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../domain/tests/fixtures/record_maintenance.json"
        ))
        .unwrap();
        let parsed: RecordMaintenanceRequest = decode(Some(fixture.clone())).unwrap();
        assert_eq!(serde_json::to_value(parsed).unwrap(), fixture);
        assert!(export_selected(&Database::new(None), None)
            .unwrap()
            .is_none());
    }

    #[test]
    fn demo_startup_imports_catalog_on_clean_and_existing_storage() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("demo.sqlite3");
        for _ in 0..2 {
            let database = Database::with_demo(Some(path.clone()), true);
            database
                .with_repository(|repository| {
                    let templates = repository.garage_templates(true).unwrap();
                    assert_eq!(templates.len(), 2);
                    assert!(templates.iter().any(|template| template.template_id.0
                        == "synthetic-uno-mille-fire-2003"
                        && template.version.get() == 2));
                    assert!(repository.garage_templates(false).unwrap().is_empty());
                    Ok(())
                })
                .unwrap();
        }
        let production = Database::new(Some(directory.path().join("production.sqlite3")));
        production
            .with_repository(|repository| {
                assert!(repository.garage_templates(false).unwrap().is_empty());
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn database_reopens_and_reports_failures_without_destroying_data() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("app.sqlite3");
        let database = Database::new(Some(path.clone()));
        database
            .with_repository(|repository| {
                repository
                    .connection()
                    .execute(
                        "INSERT INTO catalog_versions VALUES (1, 'v1', '2024-01-01')",
                        [],
                    )
                    .unwrap();
                Ok(())
            })
            .unwrap();
        drop(database);
        Database::new(Some(path))
            .with_repository(|repository| {
                let count: u32 = repository
                    .connection()
                    .query_row("SELECT count(*) FROM catalog_versions", [], |row| {
                        row.get(0)
                    })
                    .unwrap();
                assert_eq!(count, 1);
                Ok(())
            })
            .unwrap();
        let database = Database::new(Some(directory.path().to_owned()));
        assert_eq!(
            database.with_repository(|_| Ok(())).unwrap_err().code,
            "STORAGE_ERROR"
        );
    }
}
