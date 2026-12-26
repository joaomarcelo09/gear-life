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

#[test]
fn uno_demo_upgrade_and_services_remain_isolated_after_restart() {
    let directory = tempfile::tempdir().unwrap();
    let demo_path = directory.path().join("demo.sqlite3");
    let production_path = directory.path().join("production.sqlite3");
    let mut demo = Repository::open(&demo_path).unwrap();
    for snapshot in [
        include_str!("../../../fixtures/demo.json"),
        include_str!("../../../fixtures/demo-v2.json"),
        include_str!("../../../fixtures/demo-v3.json"),
        include_str!("../../../fixtures/demo-v4.json"),
        include_str!("../../../fixtures/demo-v5.json"),
    ] {
        demo.import_catalog(snapshot).unwrap();
    }
    let existing = demo.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":5,"nickname":"Existing","currentKm":100,"readingDate":"2024-01-01"})), true).unwrap().vehicle.vehicle_id.0;
    let old_components = demo
        .list_components(&request::<ListComponentsRequest>(
            json!({"vehicleId":existing}),
        ))
        .unwrap();
    let old_component = &old_components[0].component.vehicle_component_id.0;
    let old_reading = demo
        .record_odometer(&request(
            json!({"vehicleId":existing,"readingDate":"2024-02-01","kilometres":200}),
        ))
        .unwrap()
        .0;
    demo.correct_record(&request(json!({"entityType":"ODOMETER_READING","entityId":old_reading.reading_id.0,"expectedRevision":0,"replacementValues":{"readingDate":"2024-02-01","km":210},"reason":"correction"}))).unwrap();
    demo.record_maintenance(&request(json!({"vehicleId":existing,"serviceDate":"2024-03-01","kilometres":300,"actions":[{"vehicleComponentId":old_component,"type":"REPAIR"}]}))).unwrap();
    let snapshots: Vec<(i64, String)> = {
        let mut statement = demo.connection().prepare("SELECT id, snapshot FROM catalog_snapshots WHERE catalog_id='synthetic' ORDER BY version").unwrap();
        let rows = statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        rows
    };
    demo.connection().execute_batch("CREATE TRIGGER fail_uno BEFORE INSERT ON catalog_components WHEN NEW.external_id='synthetic-uno-battery' BEGIN SELECT RAISE(ABORT, 'failure'); END;").unwrap();
    assert!(demo
        .import_catalog(include_str!("../../../fixtures/demo-v6.json"))
        .is_err());
    assert_eq!(
        demo.connection()
            .query_row(
                "SELECT count(*) FROM catalog_snapshots WHERE catalog_id='synthetic'",
                [],
                |row| row.get::<_, i64>(0)
            )
            .unwrap(),
        5
    );
    demo.connection()
        .execute_batch("DROP TRIGGER fail_uno")
        .unwrap();
    demo.import_catalog(include_str!("../../../fixtures/demo-v6.json"))
        .unwrap();
    demo.import_catalog(include_str!("../../../fixtures/demo-v6.json"))
        .unwrap();
    assert_eq!(demo.garage_templates(true).unwrap().len(), 2);
    assert!(demo.garage_templates(false).unwrap().is_empty());
    let uno_request = json!({"templateId":"synthetic-uno-mille-fire-2003","templateVersion":1,"nickname":"Uno","currentKm":100,"readingDate":"2024-01-01"});
    assert!(demo
        .create_vehicle(&request(uno_request.clone()), false)
        .is_err());
    let uno = demo
        .create_vehicle(&request(uno_request), true)
        .unwrap()
        .vehicle
        .vehicle_id
        .0;
    let hatch = demo.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":5,"nickname":"Hatch","currentKm":100,"readingDate":"2024-01-01"})), true).unwrap().vehicle.vehicle_id.0;
    let components = demo
        .list_components(&request::<ListComponentsRequest>(json!({"vehicleId":uno})))
        .unwrap();
    assert_eq!(components.len(), 6);
    assert!(demo
        .list_components(&request::<ListComponentsRequest>(
            json!({"vehicleId":hatch})
        ))
        .unwrap()
        .iter()
        .all(|item| item.definition.template_id.0 == "synthetic-fictional-template"));
    let ids: std::collections::HashSet<_> = components
        .iter()
        .map(|item| &item.component.vehicle_component_id.0)
        .collect();
    assert_eq!(ids.len(), 6);
    let component = |id: &str| {
        &components
            .iter()
            .find(|item| item.component.component_definition_id.0 == id)
            .unwrap()
            .component
            .vehicle_component_id
            .0
    };
    let filter = component("synthetic-uno-oil-filter");
    let oil = component("synthetic-uno-engine-oil");
    let reservoir = component("synthetic-uno-coolant-reservoir");
    let coolant = component("synthetic-uno-coolant");
    let date = CivilDate::parse("2024-03-01").unwrap();
    for item in &components {
        let projection = demo
            .component_projection(&item.component.vehicle_component_id.0, &date)
            .unwrap();
        assert!(projection.schedule_baseline.is_none());
        assert!(projection.latest_service.is_none());
        assert!(projection.reference.is_none());
        assert!(projection.progress.is_none());
        assert!(projection.distance_remaining_km.is_none());
        assert!(projection.due_date.is_none());
    }
    let event = demo.record_maintenance(&request(json!({"vehicleId":uno,"serviceDate":"2024-02-01","kilometres":200,"costCents":1234,"actions":[{"vehicleComponentId":filter,"type":"REPLACEMENT","baselinePrecision":"EXACT"}]}))).unwrap();
    assert_eq!(event.event.km.get(), 200);
    assert_eq!(event.event.cost_cents.unwrap().get(), 1234);
    demo.record_maintenance(&request(json!({"vehicleId":uno,"serviceDate":"2024-03-01","kilometres":300,"actions":[{"vehicleComponentId":reservoir,"type":"REPLACEMENT"}]}))).unwrap();
    for id in [oil, coolant] {
        assert!(demo
            .component_projection(id, &date)
            .unwrap()
            .latest_service
            .is_none());
        assert_eq!(
            demo.list_maintenance_history(&request::<ListMaintenanceHistoryRequest>(
                json!({"vehicleId":uno,"componentId":id})
            ))
            .unwrap()
            .totals
            .event_count,
            0
        );
    }
    drop(demo);
    let mut demo = Repository::open(&demo_path).unwrap();
    demo.import_catalog(include_str!("../../../fixtures/demo-v6.json"))
        .unwrap();
    for (id, snapshot) in snapshots {
        assert_eq!(
            demo.connection()
                .query_row(
                    "SELECT snapshot FROM catalog_snapshots WHERE id=?1",
                    [id],
                    |row| row.get::<_, String>(0)
                )
                .unwrap(),
            snapshot
        );
    }
    assert_eq!(
        demo.list_components(&request::<ListComponentsRequest>(
            json!({"vehicleId":existing})
        ))
        .unwrap()
        .len(),
        old_components.len()
    );
    assert_eq!(demo.correction_records(&existing).unwrap().audits.len(), 1);
    assert_eq!(
        demo.list_maintenance_history(&request::<ListMaintenanceHistoryRequest>(
            json!({"vehicleId":existing})
        ))
        .unwrap()
        .totals
        .event_count,
        1
    );
    assert_eq!(
        demo.list_maintenance_history(&request::<ListMaintenanceHistoryRequest>(
            json!({"vehicleId":uno})
        ))
        .unwrap()
        .totals
        .event_count,
        2
    );
    assert!(demo
        .component_projection(oil, &date)
        .unwrap()
        .latest_service
        .is_none());
    let production = Repository::open(&production_path).unwrap();
    assert!(production.list_vehicles().unwrap().is_empty());
    assert!(production.garage_templates(false).unwrap().is_empty());
}

#[test]
fn expanded_uno_preserves_pinned_vehicles_and_isolates_services() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("demo.sqlite3");
    let mut demo = Repository::open(&path).unwrap();
    demo.import_catalog(include_str!("../../../fixtures/demo-v4.json"))
        .unwrap();
    let hatch4 = demo.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":4,"nickname":"Hatch 4","currentKm":100,"readingDate":"2024-01-01"})), true).unwrap().vehicle.vehicle_id.0;
    demo.import_catalog(include_str!("../../../fixtures/demo-v5.json"))
        .unwrap();
    let hatch5 = demo.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":5,"nickname":"Hatch 5","currentKm":100,"readingDate":"2024-01-01"})), true).unwrap().vehicle.vehicle_id.0;
    demo.import_catalog(include_str!("../../../fixtures/demo-v6.json"))
        .unwrap();
    let old_uno = demo.create_vehicle(&request(json!({"templateId":"synthetic-uno-mille-fire-2003","templateVersion":1,"nickname":"Old Uno","currentKm":100,"readingDate":"2024-01-01"})), true).unwrap().vehicle.vehicle_id.0;
    let old: Vec<_> = [&hatch4, &hatch5, &old_uno]
        .iter()
        .map(|id| {
            demo.list_components(&request::<ListComponentsRequest>(json!({"vehicleId":id})))
                .unwrap()
        })
        .collect();
    drop(demo);
    let mut demo = Repository::open(&path).unwrap();
    demo.import_catalog(include_str!("../../../fixtures/demo-v7.json"))
        .unwrap();
    let uno = demo.create_vehicle(&request(json!({"templateId":"synthetic-uno-mille-fire-2003","templateVersion":2,"nickname":"New Uno","currentKm":100,"readingDate":"2024-01-01"})), true).unwrap().vehicle.vehicle_id.0;
    let components = demo
        .list_components(&request::<ListComponentsRequest>(json!({"vehicleId":uno})))
        .unwrap();
    assert_eq!(components.len(), 20);
    let steering = &components
        .iter()
        .find(|item| item.definition.component_definition_id.0 == "synthetic-uno-steering-gear")
        .unwrap()
        .component
        .vehicle_component_id
        .0;
    let date = CivilDate::parse("2024-02-01").unwrap();
    for item in &components {
        let projection = demo
            .component_projection(&item.component.vehicle_component_id.0, &date)
            .unwrap();
        assert!(projection.schedule_baseline.is_none());
        assert!(projection.latest_service.is_none());
        assert!(projection.reference.is_none());
    }
    demo.record_maintenance(&request(json!({"vehicleId":uno,"serviceDate":"2024-02-01","kilometres":200,"actions":[{"vehicleComponentId":steering,"type":"INSPECTION","findings":"Folga observada"}]}))).unwrap();
    for item in &components {
        let id = &item.component.vehicle_component_id.0;
        let history = demo
            .list_maintenance_history(&request::<ListMaintenanceHistoryRequest>(
                json!({"vehicleId":uno,"componentId":id}),
            ))
            .unwrap();
        assert_eq!(
            history.totals.event_count,
            if id == steering { 1 } else { 0 }
        );
        if id != steering {
            let projection = demo.component_projection(id, &date).unwrap();
            assert!(projection.latest_service.is_none());
            assert!(projection.schedule_baseline.is_none());
        }
    }
    drop(demo);
    let mut demo = Repository::open(&path).unwrap();
    demo.import_catalog(include_str!("../../../fixtures/demo-v7.json"))
        .unwrap();
    for (id, expected) in [&hatch4, &hatch5, &old_uno].iter().zip(old) {
        let actual = demo
            .list_components(&request::<ListComponentsRequest>(json!({"vehicleId":id})))
            .unwrap();
        assert_eq!(
            serde_json::to_value(actual).unwrap(),
            serde_json::to_value(expected).unwrap()
        );
    }
    assert!(demo.garage_templates(false).unwrap().is_empty());
}
