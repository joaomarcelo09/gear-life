use gear_life_domain::{CreateVehicleRequest, ListComponentsRequest, RecordOdometerRequest};
use gear_life_repositories::{Repository, StorageError};
use serde_json::json;

fn create_request(name: &str) -> CreateVehicleRequest {
    serde_json::from_value(json!({"templateId":"synthetic-fictional-template","templateVersion":1,"nickname":name,"currentKm":100,"readingDate":"2024-02-01"})).unwrap()
}

fn reading(vehicle: &str, date: &str, km: u64) -> RecordOdometerRequest {
    serde_json::from_value(json!({"vehicleId":vehicle,"readingDate":date,"kilometres":km})).unwrap()
}

#[test]
fn garage_is_atomic_isolated_and_persistent() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("demo.sqlite3");
    let mut repository = Repository::open(&path).unwrap();
    repository
        .import_catalog(include_str!("../../../fixtures/demo.json"))
        .unwrap();
    assert!(matches!(
        repository.create_vehicle(&create_request("production"), false),
        Err(StorageError::UnsupportedTemplate)
    ));
    repository.connection().execute_batch("CREATE TRIGGER fail_component BEFORE INSERT ON vehicle_components BEGIN SELECT RAISE(ABORT, 'test'); END;").unwrap();
    assert!(repository
        .create_vehicle(&create_request("rollback"), true)
        .is_err());
    assert!(repository.list_vehicles().unwrap().is_empty());
    repository
        .connection()
        .execute_batch("DROP TRIGGER fail_component")
        .unwrap();
    let first = repository
        .create_vehicle(&create_request("first"), true)
        .unwrap();
    let second = repository
        .create_vehicle(&create_request("second"), true)
        .unwrap();
    let first_id = first.vehicle.vehicle_id.0;
    let second_id = second.vehicle.vehicle_id.0;
    let components: ListComponentsRequest =
        serde_json::from_value(json!({"vehicleId":first_id})).unwrap();
    assert_eq!(repository.list_components(&components).unwrap().len(), 1);
    assert_eq!(first.component_counts.unknown, 1);
    assert!(matches!(
        repository.record_odometer(&reading(&first_id, "2024-01-01", 101)),
        Err(StorageError::ChronologyConflict)
    ));
    repository
        .record_odometer(&reading(&first_id, "2024-01-01", 90))
        .unwrap();
    repository
        .record_odometer(&reading(&first_id, "2024-02-01", 100))
        .unwrap();
    repository
        .record_odometer(&reading(&first_id, "2024-03-01", 120))
        .unwrap();
    assert!(matches!(
        repository.record_odometer(&reading(&first_id, "2024-02-15", 121)),
        Err(StorageError::ChronologyConflict)
    ));
    repository
        .record_odometer(&reading(&second_id, "2024-03-01", 101))
        .unwrap();
    drop(repository);
    let repository = Repository::open(&path).unwrap();
    assert_eq!(repository.list_vehicles().unwrap().len(), 2);
    assert_eq!(
        repository.get_vehicle(&first_id).unwrap().latest_km.get(),
        120
    );
    assert_eq!(
        repository.get_vehicle(&second_id).unwrap().latest_km.get(),
        101
    );
}

#[test]
fn upgrades_populated_version_three_without_losing_catalog() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("old.sqlite3");
    let connection = rusqlite::Connection::open(&path).unwrap();
    connection
        .execute_batch(include_str!("../../../migrations/001_catalog_versions.sql"))
        .unwrap();
    connection
        .execute_batch(include_str!("../../../migrations/002_catalog_entries.sql"))
        .unwrap();
    connection
        .execute_batch(include_str!(
            "../../../migrations/003_catalog_snapshots.sql"
        ))
        .unwrap();
    connection
        .execute(
            "INSERT INTO catalog_versions VALUES (1, 'old', '2024-01-01')",
            [],
        )
        .unwrap();
    connection.pragma_update(None, "user_version", 3).unwrap();
    drop(connection);
    let repository = Repository::open(&path).unwrap();
    let count: u32 = repository
        .connection()
        .query_row(
            "SELECT count(*) FROM catalog_versions WHERE id=1",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(count, 1);
    assert!(repository.list_vehicles().unwrap().is_empty());
}

#[test]
fn requests_reject_invalid_readings() {
    assert!(serde_json::from_value::<RecordOdometerRequest>(
        json!({"vehicleId":"v","readingDate":"2024-02-30","kilometres":0})
    )
    .is_err());
    assert!(serde_json::from_value::<RecordOdometerRequest>(
        json!({"vehicleId":"v","readingDate":"2024-01-01","kilometres":-1})
    )
    .is_err());
    assert!(serde_json::from_value::<RecordOdometerRequest>(
        json!({"vehicleId":"v","readingDate":"2024-01-01","kilometres":1.5})
    )
    .is_err());
    let today = gear_life_domain::CivilDate::parse("2024-01-01").unwrap();
    assert!(reading("v", "2024-01-02", 0).validate(&today).is_err());
}

#[test]
fn readings_reject_same_day_decrease_and_every_later_observation() {
    let mut repository = Repository::open_in_memory().unwrap();
    repository
        .import_catalog(include_str!("../../../fixtures/demo.json"))
        .unwrap();
    let vehicle = repository
        .create_vehicle(&create_request("test"), true)
        .unwrap()
        .vehicle
        .vehicle_id
        .0;
    repository
        .record_odometer(&reading(&vehicle, "2024-03-01", 1200))
        .unwrap();
    repository
        .record_odometer(&reading(&vehicle, "2024-03-01", 1600))
        .unwrap();
    assert!(matches!(
        repository.record_odometer(&reading(&vehicle, "2024-02-15", 1500)),
        Err(StorageError::ChronologyConflict)
    ));
    assert!(matches!(
        repository.record_odometer(&reading(&vehicle, "2024-03-01", 900)),
        Err(StorageError::ChronologyConflict)
    ));
    repository
        .record_odometer(&reading(&vehicle, "2024-02-15", 1200))
        .unwrap();
    repository
        .record_odometer(&reading(&vehicle, "2024-03-01", 1600))
        .unwrap();
    let count: u64 = repository
        .connection()
        .query_row(
            "SELECT count(*) FROM odometer_readings WHERE vehicle_id=?1",
            [&vehicle],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(count, 5);
}

#[test]
fn only_current_eligible_template_can_create_vehicles() {
    let mut repository = Repository::open_in_memory().unwrap();
    let mut catalog: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/demo.json")).unwrap();
    repository.import_catalog(&catalog.to_string()).unwrap();
    let original = repository
        .create_vehicle(&create_request("old"), true)
        .unwrap();
    catalog["version"] = 2.into();
    catalog["templates"][0]["template"]["version"] = 2.into();
    catalog["components"][0]["definition"]["templateVersion"] = 2.into();
    repository.import_catalog(&catalog.to_string()).unwrap();
    assert!(matches!(
        repository.create_vehicle(&create_request("stale"), true),
        Err(StorageError::UnsupportedTemplate)
    ));
    let mut current = create_request("current");
    current.template_version = gear_life_domain::Version::new(2).unwrap();
    repository.create_vehicle(&current, true).unwrap();
    catalog["version"] = 3.into();
    catalog["templates"][0]["template"]["version"] = 3.into();
    catalog["templates"][0]["template"]["reviewStatus"] = "REJECTED".into();
    catalog["components"][0]["definition"]["templateVersion"] = 3.into();
    repository.import_catalog(&catalog.to_string()).unwrap();
    current.template_version = gear_life_domain::Version::new(3).unwrap();
    assert!(repository.garage_templates(true).unwrap().is_empty());
    assert!(matches!(
        repository.create_vehicle(&current, true),
        Err(StorageError::UnsupportedTemplate)
    ));
    assert_eq!(repository.list_vehicles().unwrap().len(), 2);
    assert_eq!(
        repository
            .get_vehicle(&original.vehicle.vehicle_id.0)
            .unwrap()
            .vehicle
            .template_version
            .get(),
        1
    );
}
