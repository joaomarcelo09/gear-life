pub mod bridge {
    use std::path::PathBuf;
    use std::sync::Mutex;

    use gear_life_domain::*;
    use gear_life_repositories::Repository;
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

    fn decode<T: DeserializeOwned>(request: Value) -> Result<T, IpcError> {
        serde_json::from_value(request).map_err(|_| invalid())
    }

    fn today() -> CivilDate {
        CivilDate::parse(&chrono::Local::now().date_naive().to_string())
            .expect("system date must be valid")
    }

    pub struct Database {
        path: Option<PathBuf>,
        repository: Mutex<Option<Repository>>,
    }

    impl Database {
        pub fn new(path: Option<PathBuf>) -> Self {
            let repository = path.as_ref().and_then(|path| {
                std::fs::create_dir_all(path.parent()?).ok()?;
                Repository::open(path).ok()
            });
            Self {
                path,
                repository: Mutex::new(repository),
            }
        }

        fn with_repository<T>(
            &self,
            operation: impl FnOnce(&Repository) -> Result<T, IpcError>,
        ) -> Result<T, IpcError> {
            let mut repository = self.repository.lock().map_err(|_| storage())?;
            if repository.is_none() {
                let path = self.path.as_ref().ok_or_else(storage)?;
                std::fs::create_dir_all(path.parent().ok_or_else(storage)?)
                    .map_err(|_| storage())?;
                *repository = Some(Repository::open(path).map_err(|_| storage())?);
            }
            operation(repository.as_ref().ok_or_else(storage)?)
        }
    }

    #[tauri::command]
    pub fn list_vehicle_templates(
        request: Value,
        database: tauri::State<'_, Database>,
    ) -> Result<ListVehicleTemplatesResponse, IpcError> {
        let _: ListVehicleTemplatesRequest = decode(request)?;
        database.with_repository(|repository| {
            repository
                .connection()
                .query_row("SELECT count(*) FROM catalog_entries", [], |row| {
                    row.get::<_, u64>(0)
                })
                .map_err(|_| storage())?;
            Ok(ListVehicleTemplatesResponse { templates: vec![] })
        })
    }

    macro_rules! command {
        ($name:ident, $request:ty, $response:ty, $validate:expr) => {
            #[tauri::command]
            pub fn $name(request: Value) -> Result<$response, IpcError> {
                let request: $request = decode(request)?;
                let validate: fn(&$request) -> DomainResult<()> = $validate;
                validate(&request)?;
                Err(not_implemented())
            }
        };
    }

    command!(
        create_vehicle,
        CreateVehicleRequest,
        CreateVehicleResponse,
        |r| r.validate(&today())
    );
    command!(get_vehicle, GetVehicleRequest, GetVehicleResponse, |r| {
        required(&r.vehicle_id.0, "vehicleId")
    });
    command!(
        list_components,
        ListComponentsRequest,
        ListComponentsResponse,
        |r| required(&r.vehicle_id.0, "vehicleId")
    );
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
    command!(
        record_odometer,
        RecordOdometerRequest,
        RecordOdometerResponse,
        |r| r.validate(&today())
    );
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
    command!(
        export_backup,
        ExportBackupRequest,
        ExportBackupResponse,
        |r| required(&r.destination, "destination")
    );

    #[cfg(test)]
    mod tests {
        use super::*;
        use serde_json::json;

        #[test]
        fn requests_validate_and_unimplemented_commands_return_safe_errors() {
            let error = get_vehicle(json!({ "vehicleId": "" })).unwrap_err();
            assert_eq!(
                serde_json::to_value(error).unwrap(),
                json!({"code":"REQUIRED", "field":"vehicleId", "message":"Value is required"})
            );
            let error = create_vehicle(json!({ "templateId":"t", "templateVersion":1, "nickname":"n", "currentKm":0, "readingDate":"2024-01-01" })).unwrap_err();
            assert_eq!(error.code, "NOT_IMPLEMENTED");
            assert_eq!(
                record_odometer(json!({"vehicleId":"v", "readingDate":"bad", "kilometres":0}))
                    .unwrap_err()
                    .code,
                "INVALID_VALUE"
            );
            assert_eq!(
                list_components(json!({"vehicleId":"v"})).unwrap_err().code,
                "NOT_IMPLEMENTED"
            );
            assert_eq!(
                get_component_projection(json!({"vehicleComponentId":"c"}))
                    .unwrap_err()
                    .code,
                "NOT_IMPLEMENTED"
            );
            assert_eq!(
                get_vehicle_projections(json!({"vehicleId":"v"}))
                    .unwrap_err()
                    .code,
                "NOT_IMPLEMENTED"
            );
            let fixture: Value = serde_json::from_str(include_str!(
                "domain/tests/fixtures/record_maintenance.json"
            ))
            .unwrap();
            let parsed: RecordMaintenanceRequest = decode(fixture.clone()).unwrap();
            assert_eq!(serde_json::to_value(parsed).unwrap(), fixture);
            assert_eq!(
                record_maintenance(fixture).unwrap_err().code,
                "NOT_IMPLEMENTED"
            );
            assert_eq!(
                list_maintenance_history(json!({"vehicleId":"v"}))
                    .unwrap_err()
                    .code,
                "NOT_IMPLEMENTED"
            );
            assert_eq!(correct_record(json!({"entityType":"VEHICLE", "entityId":"v", "expectedRevision":0, "replacementValues":{"nickname":"n", "usageProfile":null}, "reason":"fix"})).unwrap_err().code, "NOT_IMPLEMENTED");
            assert_eq!(
                export_backup(json!({"destination":"backup"}))
                    .unwrap_err()
                    .code,
                "NOT_IMPLEMENTED"
            );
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
}
