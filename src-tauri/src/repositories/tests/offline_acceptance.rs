use gear_life_domain::{CivilDate, ListComponentsRequest, ListMaintenanceHistoryRequest};
use gear_life_repositories::Repository;
use serde::de::DeserializeOwned;
use serde_json::{json, Value};

fn request<T: DeserializeOwned>(value: Value) -> T {
    serde_json::from_value(value).unwrap()
}

#[test]
fn synthetic_workflow_survives_restart_and_backup_without_production_data() {
    let directory = tempfile::tempdir().unwrap();
    let production_path = directory.path().join("production.sqlite3");
    let demo_path = directory.path().join("demo.sqlite3");
    let backup_path = directory.path().join("backup.sqlite3");
    let production = Repository::open(&production_path).unwrap();
    assert!(production.list_vehicle_templates().unwrap().is_empty());
    drop(production);

    let mut demo = Repository::open(&demo_path).unwrap();
    demo.import_catalog(include_str!("../../../fixtures/demo-v5.json"))
        .unwrap();
    let vehicle = demo.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":5,"nickname":"Acceptance","currentKm":100,"readingDate":"2024-01-01","usageProfile":"NORMAL"})), true).unwrap().vehicle.vehicle_id.0;
    let components = demo
        .list_components(&request::<ListComponentsRequest>(
            json!({"vehicleId":vehicle}),
        ))
        .unwrap();
    assert!(components.len() >= 2);
    let first = &components
        .iter()
        .find(|item| item.component.component_definition_id.0 == "synthetic-interval")
        .unwrap()
        .component
        .vehicle_component_id
        .0;
    let second = &components
        .iter()
        .find(|item| item.component.component_definition_id.0 != "synthetic-interval")
        .unwrap()
        .component
        .vehicle_component_id
        .0;
    let reading = demo
        .record_odometer(&request(
            json!({"vehicleId":vehicle,"readingDate":"2024-02-01","kilometres":200}),
        ))
        .unwrap()
        .0;
    demo.correct_record(&request(json!({"entityType":"ODOMETER_READING","entityId":reading.reading_id.0,"expectedRevision":0,"replacementValues":{"readingDate":"2024-02-01","km":210},"reason":"mistyped"}))).unwrap();
    let service = demo.record_maintenance(&request(json!({"vehicleId":vehicle,"serviceDate":"2024-03-01","kilometres":300,"actions":[{"vehicleComponentId":first,"type":"FLUID_CHANGE","baselinePrecision":"EXACT"},{"vehicleComponentId":second,"type":"REPAIR"}]}))).unwrap();
    assert_eq!(service.actions.len(), 2);
    let date = CivilDate::parse("2024-03-01").unwrap();
    let oil_projection = demo.component_projection(first, &date).unwrap();
    assert_eq!(
        oil_projection.schedule_baseline.unwrap().km.unwrap().get(),
        300
    );
    assert_eq!(oil_projection.progress, Some(0.0));
    let projections = demo.vehicle_projections(&vehicle, &date).unwrap();
    assert_eq!(projections.projections.len(), components.len());
    let history = demo
        .list_maintenance_history(&request::<ListMaintenanceHistoryRequest>(
            json!({"vehicleId":vehicle}),
        ))
        .unwrap();
    assert_eq!(history.totals.event_count, 1);
    let audits = demo.correction_records(&vehicle).unwrap().audits;
    assert_eq!(audits.len(), 1);
    assert_eq!(audits[0].reason, "mistyped");
    assert_eq!(audits[0].new_values["km"], json!(210));
    assert_eq!(audits[0].new_values["readingDate"], json!("2024-02-01"));
    demo.export_backup(&backup_path).unwrap();
    drop(demo);

    for path in [&demo_path, &backup_path] {
        let reopened = Repository::open(path).unwrap();
        assert_eq!(
            reopened
                .vehicle_projections(&vehicle, &date)
                .unwrap()
                .projections,
            projections.projections
        );
        assert_eq!(
            reopened
                .list_maintenance_history(&request::<ListMaintenanceHistoryRequest>(
                    json!({"vehicleId":vehicle})
                ))
                .unwrap()
                .totals
                .event_count,
            1
        );
        assert_eq!(
            reopened.correction_records(&vehicle).unwrap().audits.len(),
            1
        );
    }
    let production = Repository::open(&production_path).unwrap();
    assert!(production.list_vehicles().unwrap().is_empty());
    assert!(production.list_vehicle_templates().unwrap().is_empty());
}
