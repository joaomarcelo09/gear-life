use gear_life_repositories::Repository;
use rusqlite::Connection;
use serde_json::{json, Value};
use tempfile::tempdir;

fn fixture() -> Value {
    serde_json::from_str(include_str!(
        "../../domain/tests/fixtures/catalog/valid.json"
    ))
    .unwrap()
}

fn reviewed() -> Value {
    let mut value = fixture();
    value["catalogId"] = json!("test-production");
    value["provenance"] = json!("PRODUCTION");
    let source = |id: &str, component: Value| {
        json!({
            "source": {"sourceId": id, "title": "Test", "urlOrDocumentId": id, "sectionOrPage": "Example", "variant": "Example", "conditions": "Example", "retrievedOn": "2024-01-01", "evidenceClass": "OFFICIAL", "reviewStatus": "VERIFIED", "notes": null},
            "provenance": "PRODUCTION", "purpose": "APPLICABILITY",
            "vehicle": {"make": "Example", "model": "Example", "modelYear": 2000, "engine": "Example", "body": "Example", "market": "Example", "variant": "Example"},
            "componentId": component, "usageProfile": null, "publisher": null,
            "applicability": "Example", "interpretation": "Example", "limitations": "Test only"
        })
    };
    value["sources"] = json!([
        source("vehicle", Value::Null),
        source("component", json!("component"))
    ]);
    value["templates"][0]["template"]["reviewStatus"] = json!("VERIFIED");
    value["templates"][0]["sourceIds"] = json!(["vehicle"]);
    value["components"][0]["sourceIds"] = json!(["component"]);
    value
}

#[test]
fn snapshots_are_transactional_immutable_and_survive_restart() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("catalog.sqlite");
    let mut repository = Repository::open(&path).unwrap();
    assert!(repository.list_vehicle_templates().unwrap().is_empty());
    let first = fixture();
    repository.import_catalog(&first.to_string()).unwrap();
    repository.import_catalog(&first.to_string()).unwrap();
    assert!(repository.list_vehicle_templates().unwrap().is_empty());
    let mut conflicting = first.clone();
    conflicting["templates"][0]["template"]["make"] = json!("Changed");
    assert!(repository.import_catalog(&conflicting.to_string()).is_err());
    let mut invalid = first.clone();
    invalid["version"] = json!(2);
    invalid["components"][0]["definition"]["parentId"] = json!("missing");
    assert!(repository.import_catalog(&invalid.to_string()).is_err());
    let mut second = first.clone();
    second["version"] = json!(2);
    repository.connection().execute_batch("CREATE TRIGGER test_failure BEFORE INSERT ON catalog_rules BEGIN SELECT RAISE(ABORT, 'failure'); END;").unwrap();
    assert!(repository.import_catalog(&second.to_string()).is_err());
    let count: u32 = repository
        .connection()
        .query_row("SELECT count(*) FROM catalog_snapshots", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(count, 1);
    repository
        .connection()
        .execute_batch("DROP TRIGGER test_failure")
        .unwrap();
    repository.import_catalog(&second.to_string()).unwrap();
    assert!(repository
        .connection()
        .execute("UPDATE catalog_components SET data = 'changed'", [])
        .is_err());
    assert!(repository
        .connection()
        .execute(
            "INSERT INTO catalog_components VALUES (1, 'extra', 'template', NULL, '{}')",
            []
        )
        .is_err());
    assert!(repository
        .connection()
        .execute(
            "INSERT INTO catalog_rules VALUES (999, 'bad', 'missing', NULL, '{}')",
            []
        )
        .is_err());
    drop(repository);
    let repository = Repository::open(&path).unwrap();
    let snapshots: Vec<String> = repository
        .connection()
        .prepare("SELECT snapshot FROM catalog_snapshots ORDER BY version")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(snapshots.len(), 2);
    assert_eq!(serde_json::from_str::<Value>(&snapshots[0]).unwrap(), first);
    assert!(repository.list_vehicle_templates().unwrap().is_empty());
    let violations: u32 = repository
        .connection()
        .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(violations, 0);
}

#[test]
fn listing_uses_only_eligible_templates_in_latest_snapshot() {
    let mut repository = Repository::open_in_memory().unwrap();
    let mut value = reviewed();
    repository.import_catalog(&value.to_string()).unwrap();
    assert_eq!(repository.list_vehicle_templates().unwrap().len(), 1);
    value["version"] = json!(2);
    value["templates"][0]["template"]["version"] = json!(2);
    value["templates"][0]["template"]["reviewStatus"] = json!("REJECTED");
    value["components"][0]["definition"]["templateVersion"] = json!(2);
    repository.import_catalog(&value.to_string()).unwrap();
    assert!(repository.list_vehicle_templates().unwrap().is_empty());
}

#[test]
fn template_ownership_is_exclusive_across_catalogs_and_versions() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("catalog.sqlite");
    let mut repository = Repository::open(&path).unwrap();
    let first = reviewed();
    repository.import_catalog(&first.to_string()).unwrap();
    repository.import_catalog(&first.to_string()).unwrap();

    let mut conflict = first.clone();
    conflict["catalogId"] = json!("other-release");
    conflict["components"][0]["definition"]["displayName"] = json!("Different inventory");
    assert!(repository.import_catalog(&conflict.to_string()).is_err());
    conflict["version"] = json!(2);
    conflict["templates"][0]["template"]["version"] = json!(2);
    conflict["components"][0]["definition"]["templateVersion"] = json!(2);
    assert!(repository.import_catalog(&conflict.to_string()).is_err());

    let count: u32 = repository
        .connection()
        .query_row(
            "SELECT count(*) FROM catalog_snapshots WHERE catalog_id = 'other-release'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(count, 0);
    assert_eq!(repository.list_vehicle_templates().unwrap().len(), 1);

    conflict["templates"][0]["template"]["templateId"] = json!("other-template");
    conflict["components"][0]["definition"]["templateId"] = json!("other-template");
    repository.import_catalog(&conflict.to_string()).unwrap();
    repository.import_catalog(&conflict.to_string()).unwrap();
    assert_eq!(repository.list_vehicle_templates().unwrap().len(), 2);

    drop(repository);
    let mut repository = Repository::open(&path).unwrap();
    assert_eq!(repository.list_vehicle_templates().unwrap().len(), 2);
    repository.import_catalog(&first.to_string()).unwrap();
    repository.import_catalog(&conflict.to_string()).unwrap();
    let stored: String = repository.connection().query_row(
        "SELECT snapshot FROM catalog_snapshots WHERE catalog_id = 'test-production' AND version = 1",
        [],
        |row| row.get(0),
    ).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&stored).unwrap(), first);
}

#[test]
fn legacy_conflicting_ownership_does_not_list_ambiguous_templates() {
    let mut repository = Repository::open_in_memory().unwrap();
    let first = reviewed();
    repository.import_catalog(&first.to_string()).unwrap();
    let mut other = first.clone();
    other["catalogId"] = json!("other-release");
    repository
        .connection()
        .execute(
            "INSERT INTO catalog_snapshots (catalog_id, version, snapshot) VALUES (?1, 1, ?2)",
            rusqlite::params!["other-release", other.to_string()],
        )
        .unwrap();
    let id = repository.connection().last_insert_rowid();
    repository
        .connection()
        .execute(
            "INSERT INTO catalog_templates VALUES (?1, 'template', '{}')",
            [id],
        )
        .unwrap();
    assert!(repository.list_vehicle_templates().is_err());
    assert!(repository.import_catalog(&first.to_string()).is_err());
}

#[test]
fn upgrades_populated_version_two_and_reopens() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("old.sqlite");
    let connection = Connection::open(&path).unwrap();
    connection
        .execute_batch(include_str!("../../../migrations/001_catalog_versions.sql"))
        .unwrap();
    connection
        .execute_batch(include_str!("../../../migrations/002_catalog_entries.sql"))
        .unwrap();
    connection.execute_batch("INSERT INTO catalog_versions VALUES (1, 'old', '2024-01-01'); INSERT INTO catalog_entries VALUES (1, 1, 'old'); PRAGMA user_version = 2;").unwrap();
    drop(connection);
    for _ in 0..2 {
        let repository = Repository::open(&path).unwrap();
        let count: u32 = repository
            .connection()
            .query_row(
                "SELECT count(*) FROM catalog_entries WHERE external_id = 'old'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
        assert!(repository.list_vehicle_templates().unwrap().is_empty());
    }
}
