use gear_life_repositories::{Repository, StorageError, SCHEMA_VERSION};
use rusqlite::Connection;
use tempfile::tempdir;

fn assert_foreign_keys(repository: &Repository) {
    let connection = repository.connection();
    let enabled: bool = connection
        .pragma_query_value(None, "foreign_keys", |row| row.get(0))
        .unwrap();
    assert!(enabled);
    assert!(connection
        .execute(
            "INSERT INTO catalog_entries (catalog_version_id, external_id) VALUES (999, 'missing')",
            []
        )
        .is_err());
    let violations: u32 = connection
        .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(violations, 0);
}

fn assert_catalog_versions_immutable(repository: &Repository) {
    let connection = repository.connection();
    let enabled: bool = connection
        .pragma_query_value(None, "recursive_triggers", |row| row.get(0))
        .unwrap();
    assert!(enabled);
    for statement in [
        "INSERT OR REPLACE INTO catalog_versions VALUES (1, 'changed', '2026-01-01')",
        "INSERT OR REPLACE INTO catalog_versions VALUES (1, 'v1', '2026-02-01')",
        "INSERT OR REPLACE INTO catalog_versions VALUES (2, 'v1', '2026-02-01')",
    ] {
        assert!(connection.execute(statement, []).is_err());
    }
    let metadata: (i64, String, String) = connection
        .query_row(
            "SELECT id, version, created_at FROM catalog_versions",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .unwrap();
    assert_eq!(metadata, (1, "v1".into(), "2026-01-01".into()));
    let reference: (i64, String) = connection
        .query_row(
            "SELECT catalog_version_id, external_id FROM catalog_entries",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap();
    assert_eq!(reference, (1, "item".into()));
    assert_foreign_keys(repository);
}

#[test]
fn fresh_memory_databases_enable_foreign_keys() {
    for _ in 0..2 {
        let repository = Repository::open_in_memory().unwrap();
        let version: u32 = repository
            .connection()
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        assert_eq!(version, SCHEMA_VERSION);
        assert_foreign_keys(&repository);
        repository
            .connection()
            .execute(
                "INSERT INTO catalog_versions VALUES (1, 'v1', '2026-01-01')",
                [],
            )
            .unwrap();
        repository
            .connection()
            .execute("INSERT INTO catalog_entries VALUES (1, 1, 'item')", [])
            .unwrap();
        assert_catalog_versions_immutable(&repository);
    }
}

#[test]
fn committed_records_survive_reopening_and_initialization() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("storage.sqlite");
    {
        let mut repository = Repository::open(&path).unwrap();
        assert_foreign_keys(&repository);
        repository
            .transaction(|transaction| {
                transaction.execute(
                    "INSERT INTO catalog_versions VALUES (1, 'v1', '2026-01-01')",
                    [],
                )?;
                transaction.execute("INSERT INTO catalog_entries VALUES (1, 1, 'item')", [])?;
                Ok(())
            })
            .unwrap();
        assert_catalog_versions_immutable(&repository);
    }
    for _ in 0..2 {
        let repository = Repository::open(&path).unwrap();
        assert_foreign_keys(&repository);
        assert_catalog_versions_immutable(&repository);
        let count: u32 = repository.connection().query_row("SELECT count(*) FROM catalog_entries WHERE catalog_version_id = 1 AND external_id = 'item'", [], |row| row.get(0)).unwrap();
        assert_eq!(count, 1);
        assert!(repository
            .connection()
            .execute(
                "UPDATE catalog_versions SET version = 'changed' WHERE id = 1",
                []
            )
            .is_err());
        assert!(repository
            .connection()
            .execute("DELETE FROM catalog_versions WHERE id = 1", [])
            .is_err());
    }
}

#[test]
fn upgrades_populated_previous_schema() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("storage.sqlite");
    {
        let connection = Connection::open(&path).unwrap();
        connection
            .execute_batch(include_str!("../../../migrations/001_catalog_versions.sql"))
            .unwrap();
        connection
            .execute(
                "INSERT INTO catalog_versions VALUES (1, 'v1', '2026-01-01')",
                [],
            )
            .unwrap();
        connection.pragma_update(None, "user_version", 1).unwrap();
    }
    let repository = Repository::open(&path).unwrap();
    let version: u32 = repository
        .connection()
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap();
    assert_eq!(version, SCHEMA_VERSION);
    repository
        .connection()
        .execute("INSERT INTO catalog_entries VALUES (1, 1, 'item')", [])
        .unwrap();
    assert_foreign_keys(&repository);
}

#[test]
fn future_schema_is_rejected_without_changes() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("storage.sqlite");
    {
        let connection = Connection::open(&path).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE preserved (value TEXT); INSERT INTO preserved VALUES ('keep');",
            )
            .unwrap();
        connection
            .pragma_update(None, "user_version", SCHEMA_VERSION + 1)
            .unwrap();
    }
    assert!(
        matches!(Repository::open(&path), Err(StorageError::UnsupportedSchema { found, supported }) if found == SCHEMA_VERSION + 1 && supported == SCHEMA_VERSION)
    );
    let connection = Connection::open(&path).unwrap();
    let version: u32 = connection
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap();
    let value: String = connection
        .query_row("SELECT value FROM preserved", [], |row| row.get(0))
        .unwrap();
    assert_eq!(version, SCHEMA_VERSION + 1);
    assert_eq!(value, "keep");
}

#[test]
fn failed_transaction_rolls_back() {
    let mut repository = Repository::open_in_memory().unwrap();
    let result: Result<(), StorageError> = repository.transaction(|transaction| {
        transaction.execute(
            "INSERT INTO catalog_versions VALUES (1, 'v1', '2026-01-01')",
            [],
        )?;
        transaction.execute("INSERT INTO catalog_entries VALUES (1, 999, 'invalid')", [])?;
        Ok(())
    });
    assert!(result.is_err());
    let count: u32 = repository
        .connection()
        .query_row("SELECT count(*) FROM catalog_versions", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(count, 0);
}

#[test]
fn schema_seven_upgrade_preserves_vehicles_and_reopens() {
    use gear_life_domain::CreateVehicleRequest;
    use serde_json::json;

    let directory = tempdir().unwrap();
    let path = directory.path().join("seven.sqlite");
    let mut repository = Repository::open(&path).unwrap();
    repository
        .import_catalog(include_str!("../../../fixtures/demo.json"))
        .unwrap();
    let request: CreateVehicleRequest = serde_json::from_value(json!({"templateId":"synthetic-fictional-template","templateVersion":1,"nickname":"legacy","currentKm":100,"readingDate":"2024-01-01"})).unwrap();
    let vehicle = repository
        .create_vehicle(&request, true)
        .unwrap()
        .vehicle
        .vehicle_id
        .0;
    repository.connection().execute_batch("DROP TABLE tire_rotation_positions; DROP TABLE tire_rotations; DROP TABLE tire_current_assignments; DROP TABLE tire_initial_assignments; DROP TABLE tire_assignment_revisions; DROP INDEX vehicle_components_vehicle_id; PRAGMA user_version=7;").unwrap();
    drop(repository);
    for _ in 0..2 {
        let repository = Repository::open(&path).unwrap();
        assert_eq!(
            repository.get_vehicle(&vehicle).unwrap().latest_km.get(),
            100
        );
        let count: u32 = repository
            .connection()
            .query_row(
                "SELECT count(*) FROM tire_assignment_revisions",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 0);
        assert_foreign_keys(&repository);
    }
}

#[test]
fn tire_assignment_constraints_reject_foreign_components_and_roll_back() {
    use gear_life_domain::{CreateVehicleRequest, ListComponentsRequest};
    use serde_json::json;

    let mut repository = Repository::open_in_memory().unwrap();
    repository
        .import_catalog(include_str!("../../../fixtures/demo.json"))
        .unwrap();
    let request: CreateVehicleRequest = serde_json::from_value(json!({"templateId":"synthetic-fictional-template","templateVersion":1,"nickname":"test","currentKm":100,"readingDate":"2024-01-01"})).unwrap();
    let first = repository
        .create_vehicle(&request, true)
        .unwrap()
        .vehicle
        .vehicle_id
        .0;
    let second = repository
        .create_vehicle(&request, true)
        .unwrap()
        .vehicle
        .vehicle_id
        .0;
    let list: ListComponentsRequest = serde_json::from_value(json!({"vehicleId": second})).unwrap();
    let component = repository.list_components(&list).unwrap()[0]
        .component
        .vehicle_component_id
        .0
        .clone();
    let result: Result<(), StorageError> = repository.transaction(|transaction| {
        transaction.execute(
            "INSERT INTO tire_assignment_revisions VALUES (?1, 0)",
            [&first],
        )?;
        transaction.execute(
            "INSERT INTO tire_current_assignments VALUES (?1, 'FL', ?2)",
            rusqlite::params![first, component],
        )?;
        Ok(())
    });
    assert!(result.is_err());
    let count: u32 = repository
        .connection()
        .query_row(
            "SELECT count(*) FROM tire_assignment_revisions",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(count, 0);
}
