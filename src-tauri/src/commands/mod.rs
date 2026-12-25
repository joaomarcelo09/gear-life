use std::path::PathBuf;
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

fn not_implemented() -> IpcError {
    IpcError {
        code: "NOT_IMPLEMENTED".into(),
        field: None,
        message: "This operation is not available yet".into(),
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
                    .import_catalog(include_str!("../../fixtures/demo.json"))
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

macro_rules! command {
    ($name:ident, $request:ty, $response:ty, $validate:expr) => {
        #[tauri::command]
        pub fn $name(request: Option<Value>) -> Result<$response, IpcError> {
            let request: $request = decode(request)?;
            let validate: fn(&$request) -> DomainResult<()> = $validate;
            validate(&request)?;
            Err(not_implemented())
        }
    };
}

fn garage_error(error: StorageError) -> IpcError {
    let (code, field, message) = match error {
        StorageError::NotFound => ("NOT_FOUND", "vehicleId", "Veículo não encontrado"),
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

command!(
    get_component_projection,
    GetComponentProjectionRequest,
    GetComponentProjectionResponse,
    |r| required(&r.vehicle_component_id.0, "vehicleComponentId")
);
command!(
    get_vehicle_projections,
    GetVehicleProjectionsRequest,
    GetVehicleProjectionsResponse,
    |r| required(&r.vehicle_id.0, "vehicleId")
);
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
command!(
    record_maintenance,
    RecordMaintenanceRequest,
    RecordMaintenanceResponse,
    |r| r.validate(&today())
);
command!(
    list_maintenance_history,
    ListMaintenanceHistoryRequest,
    ListMaintenanceHistoryResponse,
    |r: &ListMaintenanceHistoryRequest| {
        r.validate()?;
        if let Some(id) = &r.component_id {
            required(&id.0, "componentId")?;
        }
        Ok(())
    }
);
command!(
    correct_record,
    CorrectRecordRequest,
    CorrectRecordResponse,
    |r| r.validate(&today())
);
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

fn export_selected(
    database: &Database,
    destination: Option<PathBuf>,
) -> Result<Option<BackupResponse>, IpcError> {
    let Some(destination) = destination else {
        return Ok(None);
    };
    let version = database.with_repository(|repository| {
        repository.export_backup(&destination).map_err(backup_error)
    })?;
    Ok(Some(BackupResponse {
        destination: destination.to_string_lossy().into_owned(),
        schema_version: version,
        exported_at: chrono::Utc::now().to_rfc3339(),
    }))
}

#[tauri::command]
pub async fn export_backup(
    request: Option<Value>,
    database: tauri::State<'_, Database>,
) -> Result<Option<BackupResponse>, IpcError> {
    let _: BackupRequest = decode(request)?;
    let destination = tauri::async_runtime::spawn_blocking(|| {
        rfd::FileDialog::new()
            .set_title("Exportar cópia local")
            .set_file_name("gear-life-backup.sqlite3")
            .save_file()
    })
    .await
    .map_err(|_| backup_error(BackupError::Destination))?;
    export_selected(&database, destination)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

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
        assert_eq!(
            serde_json::to_value(not_implemented()).unwrap(),
            fixtures["notImplemented"]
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
                get_component_projection,
                get_vehicle_projections,
                record_odometer,
                record_maintenance,
                list_maintenance_history,
                correct_record,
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
            "get_component_projection",
            "get_vehicle_projections",
            "record_odometer",
            "record_maintenance",
            "list_maintenance_history",
            "correct_record",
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
    fn requests_validate_and_unimplemented_commands_return_safe_errors() {
        assert_eq!(
            get_component_projection(Some(json!({"vehicleComponentId":"c"})))
                .unwrap_err()
                .code,
            "NOT_IMPLEMENTED"
        );
        assert_eq!(
            get_vehicle_projections(Some(json!({"vehicleId":"v"})))
                .unwrap_err()
                .code,
            "NOT_IMPLEMENTED"
        );
        let fixture: Value = serde_json::from_str(include_str!(
            "../domain/tests/fixtures/record_maintenance.json"
        ))
        .unwrap();
        let parsed: RecordMaintenanceRequest = decode(Some(fixture.clone())).unwrap();
        assert_eq!(serde_json::to_value(parsed).unwrap(), fixture);
        assert_eq!(
            record_maintenance(Some(fixture)).unwrap_err().code,
            "NOT_IMPLEMENTED"
        );
        assert_eq!(
            list_maintenance_history(Some(json!({"vehicleId":"v"})))
                .unwrap_err()
                .code,
            "NOT_IMPLEMENTED"
        );
        assert_eq!(correct_record(Some(json!({"entityType":"VEHICLE", "entityId":"v", "expectedRevision":0, "replacementValues":{"nickname":"n", "usageProfile":null}, "reason":"fix"}))).unwrap_err().code, "NOT_IMPLEMENTED");
        assert!(export_selected(&Database::new(None), None)
            .unwrap()
            .is_none());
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
