use gear_life_domain::{CreateVehicleRequest, RecordTireRotationRequest};
use gear_life_repositories::{Repository, StorageError};
use serde_json::json;

#[test]
fn populated_v7_upgrade_and_v8_repair_preserve_assignments() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("upgrade.sqlite");
    let mut repo = Repository::open(&path).unwrap();
    repo.import_catalog(include_str!("../../../fixtures/demo-v7.json"))
        .unwrap();
    let request: CreateVehicleRequest = serde_json::from_value(json!({"templateId":"synthetic-uno-mille-fire-2003","templateVersion":2,"nickname":"uno","currentKm":100,"readingDate":"2024-01-01"})).unwrap();
    let vehicle = repo
        .create_vehicle(&request, true)
        .unwrap()
        .vehicle
        .vehicle_id
        .0;
    let initial = repo.tire_assignments(&vehicle).unwrap();
    repo.connection().execute_batch("DROP TABLE tire_rotation_positions; DROP TABLE tire_rotations; DROP TABLE tire_current_assignments; DROP TABLE tire_initial_assignments; DROP TABLE tire_assignment_revisions; DROP INDEX vehicle_components_vehicle_id; PRAGMA user_version=7;").unwrap();
    drop(repo);
    let repo = Repository::open(&path).unwrap();
    assert_eq!(repo.tire_assignments(&vehicle).unwrap(), initial);
    repo.connection().execute_batch("DELETE FROM tire_current_assignments; DELETE FROM tire_initial_assignments; DELETE FROM tire_assignment_revisions;").unwrap();
    drop(repo);
    let mut repo = Repository::open(&path).unwrap();
    assert_eq!(repo.tire_assignments(&vehicle).unwrap(), initial);
    let mut after = initial.assignments.clone();
    after.swap(0, 1);
    let positions: Vec<_> = initial
        .assignments
        .iter()
        .map(|entry| entry.position)
        .collect();
    for (entry, position) in after.iter_mut().zip(positions) {
        entry.position = position;
    }
    let rotation: RecordTireRotationRequest = serde_json::from_value(json!({"vehicleId":vehicle,"expectedRevision":0,"rotationDate":"2024-02-01","km":150,"before":initial.assignments,"after":after})).unwrap();
    repo.record_tire_rotation(&rotation).unwrap();
    let settled = repo.tire_assignments(&vehicle).unwrap();
    repo.connection()
        .execute(
            "DELETE FROM tire_initial_assignments WHERE vehicle_id=?1",
            [&vehicle],
        )
        .unwrap();
    drop(repo);
    for _ in 0..2 {
        let repo = Repository::open(&path).unwrap();
        assert_eq!(repo.tire_assignments(&vehicle).unwrap(), settled);
        assert_eq!(repo.tire_rotations(&vehicle).unwrap().len(), 1);
        let count: u32 = repo
            .connection()
            .query_row(
                "SELECT count(*) FROM tire_initial_assignments WHERE vehicle_id=?1",
                [&vehicle],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 4);
    }
}

#[test]
fn populated_upgrade_rolls_back_when_backfill_fails() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("rollback.sqlite");
    let mut repo = Repository::open(&path).unwrap();
    repo.import_catalog(include_str!("../../../fixtures/demo-v7.json"))
        .unwrap();
    let request: CreateVehicleRequest = serde_json::from_value(json!({"templateId":"synthetic-uno-mille-fire-2003","templateVersion":2,"nickname":"uno","currentKm":100,"readingDate":"2024-01-01"})).unwrap();
    let vehicle = repo
        .create_vehicle(&request, true)
        .unwrap()
        .vehicle
        .vehicle_id
        .0;
    repo.connection().execute_batch("DROP TABLE tire_rotation_positions; DROP TABLE tire_rotations; DROP TABLE tire_current_assignments; DROP TABLE tire_initial_assignments; DROP TABLE tire_assignment_revisions; DROP INDEX vehicle_components_vehicle_id; PRAGMA user_version=7;").unwrap();
    repo.connection().execute("DELETE FROM vehicle_components WHERE vehicle_id=?1 AND definition_id='synthetic-uno-tire-a'", [&vehicle]).unwrap();
    drop(repo);
    assert!(Repository::open(&path).is_err());
    let connection = rusqlite::Connection::open(&path).unwrap();
    let version: u32 = connection
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap();
    let tables: u32 = connection
        .query_row(
            "SELECT count(*) FROM sqlite_master WHERE name='tire_assignment_revisions'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    let vehicles: u32 = connection
        .query_row(
            "SELECT count(*) FROM vehicles WHERE id=?1",
            [&vehicle],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!((version, tables, vehicles), (7, 0, 1));
}

#[test]
fn rotations_are_atomic_revisioned_and_persistent() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("tires.sqlite");
    let mut repository = Repository::open(&path).unwrap();
    repository
        .import_catalog(include_str!("../../../fixtures/demo-v7.json"))
        .unwrap();
    let request: CreateVehicleRequest = serde_json::from_value(json!({"templateId":"synthetic-uno-mille-fire-2003","templateVersion":2,"nickname":"uno","currentKm":100,"readingDate":"2024-01-01"})).unwrap();
    let vehicle = repository
        .create_vehicle(&request, true)
        .unwrap()
        .vehicle
        .vehicle_id
        .0;
    let initial = repository.tire_assignments(&vehicle).unwrap();
    assert_eq!(initial.assignments.len(), 4);
    let mut after = initial.assignments.clone();
    let first = after[0].vehicle_component_id.clone();
    after[0].vehicle_component_id = after[1].vehicle_component_id.clone();
    after[1].vehicle_component_id = first;
    let rotation: RecordTireRotationRequest = serde_json::from_value(json!({"vehicleId":vehicle,"expectedRevision":0,"rotationDate":"2024-02-01","km":150,"before":initial.assignments,"after":after})).unwrap();
    repository.connection().execute_batch("CREATE TRIGGER fail_rotation BEFORE INSERT ON tire_rotation_positions BEGIN SELECT RAISE(ABORT, 'failure'); END;").unwrap();
    assert!(repository.record_tire_rotation(&rotation).is_err());
    assert_eq!(repository.tire_assignments(&vehicle).unwrap(), initial);
    repository
        .connection()
        .execute_batch("DROP TRIGGER fail_rotation")
        .unwrap();
    repository.record_tire_rotation(&rotation).unwrap();
    assert!(matches!(
        repository.record_tire_rotation(&rotation),
        Err(StorageError::RevisionConflict)
    ));
    let recorded = repository.tire_rotations(&vehicle).unwrap().remove(0);
    let mut correction = rotation.clone();
    correction.expected_revision = gear_life_domain::Revision::new(1).unwrap();
    correction.km = gear_life_domain::Kilometres::new(160).unwrap();
    assert!(repository
        .correct_tire_rotation(&recorded.rotation_id.0, recorded.revision, &correction, "")
        .is_err());
    repository
        .correct_tire_rotation(
            &recorded.rotation_id.0,
            recorded.revision,
            &correction,
            "correct mileage",
        )
        .unwrap();
    assert!(matches!(
        repository.correct_tire_rotation(
            &recorded.rotation_id.0,
            recorded.revision,
            &correction,
            "stale"
        ),
        Err(StorageError::RevisionConflict)
    ));
    assert_eq!(
        repository
            .correction_records(&vehicle)
            .unwrap()
            .audits
            .len(),
        1
    );
    drop(repository);
    let repository = Repository::open(&path).unwrap();
    let saved = repository.tire_assignments(&vehicle).unwrap();
    assert_eq!(saved.revision.get(), 2);
    assert_eq!(saved.assignments, after);
    let count: u32 = repository
        .connection()
        .query_row("SELECT count(*) FROM tire_rotation_positions", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(count, 4);
}

#[test]
fn service_rotation_ties_are_rejected_in_both_orders_and_corrections() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("ties.sqlite");
    let mut repo = Repository::open(&path).unwrap();
    repo.import_catalog(include_str!("../../../fixtures/demo-v7.json"))
        .unwrap();
    let create: CreateVehicleRequest = serde_json::from_value(json!({"templateId":"synthetic-uno-mille-fire-2003","templateVersion":2,"nickname":"uno","currentKm":100,"readingDate":"2024-01-01"})).unwrap();
    let vehicle = repo
        .create_vehicle(&create, true)
        .unwrap()
        .vehicle
        .vehicle_id
        .0;
    let state = repo.tire_assignments(&vehicle).unwrap();
    let mut after = state.assignments.clone();
    let first = after[0].vehicle_component_id.clone();
    after[0].vehicle_component_id = after[1].vehicle_component_id.clone();
    after[1].vehicle_component_id = first;
    let rotation: RecordTireRotationRequest = serde_json::from_value(json!({"vehicleId":vehicle,"expectedRevision":0,"rotationDate":"2024-02-01","km":200,"before":state.assignments,"after":after})).unwrap();
    let service: gear_life_domain::RecordMaintenanceRequest = serde_json::from_value(json!({"vehicleId":vehicle,"serviceDate":"2024-02-01","kilometres":200,"actions":[{"vehicleComponentId":state.assignments[0].vehicle_component_id,"type":"INSPECTION"}]})).unwrap();
    let recorded_service = repo.record_maintenance(&service).unwrap();
    assert!(matches!(
        repo.record_tire_rotation(&rotation),
        Err(StorageError::ChronologyConflict)
    ));
    assert_eq!(repo.tire_assignments(&vehicle).unwrap(), state);
    let mut later_rotation = rotation.clone();
    later_rotation.rotation_date = gear_life_domain::CivilDate::parse("2024-03-01").unwrap();
    later_rotation.km = gear_life_domain::Kilometres::new(300).unwrap();
    let recorded_rotation = repo.record_tire_rotation(&later_rotation).unwrap();
    let mut later_service = service.clone();
    later_service.service_date = gear_life_domain::CivilDate::parse("2024-04-01").unwrap();
    later_service.kilometres = gear_life_domain::Kilometres::new(400).unwrap();
    repo.record_maintenance(&later_service).unwrap();
    let mut backdated = service.clone();
    backdated.service_date = gear_life_domain::CivilDate::parse("2024-03-01").unwrap();
    backdated.kilometres = gear_life_domain::Kilometres::new(300).unwrap();
    assert!(matches!(
        repo.record_maintenance(&backdated),
        Err(StorageError::ChronologyConflict)
    ));
    let mut correction = rotation.clone();
    correction.expected_revision = gear_life_domain::Revision::new(1).unwrap();
    assert!(matches!(
        repo.correct_tire_rotation(
            &recorded_rotation.rotation_id.0,
            recorded_rotation.revision,
            &correction,
            "date"
        ),
        Err(StorageError::ChronologyConflict)
    ));
    let event_correction: gear_life_domain::CorrectRecordRequest = serde_json::from_value(json!({"entityType":"MAINTENANCE_EVENT","entityId":recorded_service.event.event_id.0,"expectedRevision":0,"replacementValues":{"serviceDate":"2024-03-01","km":300,"costCents":null,"notes":null,"evidenceReference":null},"reason":"date"})).unwrap();
    assert!(matches!(
        repo.correct_record(&event_correction),
        Err(StorageError::ChronologyConflict)
    ));
    assert!(repo.correction_records(&vehicle).unwrap().audits.is_empty());
    drop(repo);
    let mut repo = Repository::open(&path).unwrap();
    assert_eq!(repo.tire_assignments(&vehicle).unwrap().assignments, after);
    assert_eq!(
        repo.tire_rotations(&vehicle).unwrap(),
        vec![recorded_rotation]
    );
    assert!(matches!(
        repo.record_maintenance(&backdated),
        Err(StorageError::ChronologyConflict)
    ));
}

#[test]
fn unrelated_services_share_rotation_points_and_can_be_corrected() {
    for service_first in [true, false] {
        let mut repo = Repository::open_in_memory().unwrap();
        repo.import_catalog(include_str!("../../../fixtures/demo-v7.json"))
            .unwrap();
        let create: CreateVehicleRequest = serde_json::from_value(json!({"templateId":"synthetic-uno-mille-fire-2003","templateVersion":2,"nickname":"uno","currentKm":100,"readingDate":"2024-01-01"})).unwrap();
        let vehicle = repo
            .create_vehicle(&create, true)
            .unwrap()
            .vehicle
            .vehicle_id
            .0;
        let state = repo.tire_assignments(&vehicle).unwrap();
        let mut after = state.assignments.clone();
        let first = after[0].vehicle_component_id.clone();
        after[0].vehicle_component_id = after[1].vehicle_component_id.clone();
        after[1].vehicle_component_id = first;
        let rotation: RecordTireRotationRequest = serde_json::from_value(json!({"vehicleId":vehicle,"expectedRevision":0,"rotationDate":"2024-02-01","km":200,"before":state.assignments,"after":after})).unwrap();
        let components = repo
            .list_components(&serde_json::from_value(json!({"vehicleId":vehicle})).unwrap())
            .unwrap();
        let ids: Vec<_> = components
            .iter()
            .filter(|item| {
                let id = &item.definition.component_definition_id.0;
                id == "synthetic-uno-steering-gear"
                    || id == "synthetic-uno-coolant"
                    || id.starts_with("synthetic-uno-rim-")
            })
            .map(|item| item.component.vehicle_component_id.0.clone())
            .collect();
        assert!(ids.len() >= 3);
        let actions: Vec<_> = ids
            .iter()
            .map(|id| json!({"vehicleComponentId":id,"type":"INSPECTION"}))
            .collect();
        let service: gear_life_domain::RecordMaintenanceRequest = serde_json::from_value(json!({"vehicleId":vehicle,"serviceDate":"2024-02-01","kilometres":200,"actions":actions})).unwrap();
        let (event, recorded) = if service_first {
            let event = repo.record_maintenance(&service).unwrap();
            (event, repo.record_tire_rotation(&rotation).unwrap())
        } else {
            let recorded = repo.record_tire_rotation(&rotation).unwrap();
            (repo.record_maintenance(&service).unwrap(), recorded)
        };
        let unmoved: gear_life_domain::RecordMaintenanceRequest = serde_json::from_value(json!({"vehicleId":vehicle,"serviceDate":"2024-02-01","kilometres":200,"actions":[{"vehicleComponentId":state.assignments[2].vehicle_component_id,"type":"INSPECTION"}]})).unwrap();
        repo.record_maintenance(&unmoved).unwrap();
        let mixed: gear_life_domain::RecordMaintenanceRequest = serde_json::from_value(json!({"vehicleId":vehicle,"serviceDate":"2024-02-01","kilometres":200,"actions":[{"vehicleComponentId":ids[0],"type":"INSPECTION"},{"vehicleComponentId":state.assignments[0].vehicle_component_id,"type":"INSPECTION"}]})).unwrap();
        assert!(matches!(
            repo.record_maintenance(&mixed),
            Err(StorageError::ChronologyConflict)
        ));
        let correction: gear_life_domain::CorrectRecordRequest = serde_json::from_value(json!({"entityType":"MAINTENANCE_EVENT","entityId":event.event.event_id.0,"expectedRevision":0,"replacementValues":{"serviceDate":"2024-02-01","km":200,"costCents":null,"notes":"corrected","evidenceReference":null},"reason":"correction"})).unwrap();
        repo.correct_record(&correction).unwrap();
        let mut rotation_correction = rotation.clone();
        rotation_correction.expected_revision = gear_life_domain::Revision::new(1).unwrap();
        repo.correct_tire_rotation(
            &recorded.rotation_id.0,
            recorded.revision,
            &rotation_correction,
            "correction",
        )
        .unwrap();
        let action_correction: gear_life_domain::CorrectRecordRequest = serde_json::from_value(json!({"entityType":"MAINTENANCE_ACTION","entityId":event.actions[0].action_id.0,"expectedRevision":0,"replacementValues":{"vehicleComponentId":state.assignments[0].vehicle_component_id,"type":"INSPECTION","findings":null,"baselinePrecision":"UNKNOWN","ruleId":null,"ruleVersion":null},"reason":"correction"})).unwrap();
        assert!(matches!(
            repo.correct_record(&action_correction),
            Err(StorageError::ChronologyConflict)
        ));
    }
}

#[test]
fn rotation_mileage_updates_garage_and_tire_projections_without_resets() {
    let mut repo = Repository::open_in_memory().unwrap();
    repo.import_catalog(include_str!("../../../fixtures/demo-v7.json"))
        .unwrap();
    let create: CreateVehicleRequest = serde_json::from_value(json!({"templateId":"synthetic-uno-mille-fire-2003","templateVersion":2,"nickname":"uno","currentKm":10000,"readingDate":"2024-01-01"})).unwrap();
    let vehicle = repo
        .create_vehicle(&create, true)
        .unwrap()
        .vehicle
        .vehicle_id
        .0;
    let state = repo.tire_assignments(&vehicle).unwrap();
    for (index, km) in [10000, 12000].iter().enumerate() {
        repo.declare_baseline(&serde_json::from_value(json!({"vehicleComponentId":state.assignments[index].vehicle_component_id,"purpose":"INSTALLATION","date":if index == 0 { "2024-01-01" } else { "2024-02-01" },"km":km,"precision":"EXACT"})).unwrap()).unwrap();
    }
    let mut after = state.assignments.clone();
    let first = after[0].vehicle_component_id.clone();
    after[0].vehicle_component_id = after[1].vehicle_component_id.clone();
    after[1].vehicle_component_id = first;
    let mut rotation: RecordTireRotationRequest = serde_json::from_value(json!({"vehicleId":vehicle,"expectedRevision":0,"rotationDate":"2024-03-01","km":14000,"before":state.assignments,"after":after})).unwrap();
    rotation.km = gear_life_domain::Kilometres::new(11000).unwrap();
    assert!(matches!(
        repo.record_tire_rotation(&rotation),
        Err(StorageError::ChronologyConflict)
    ));
    assert_eq!(repo.tire_assignments(&vehicle).unwrap(), state);
    assert!(repo.tire_rotations(&vehicle).unwrap().is_empty());
    let positions: i64 = repo
        .connection()
        .query_row("SELECT count(*) FROM tire_rotation_positions", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(positions, 0);
    rotation.km = gear_life_domain::Kilometres::new(14000).unwrap();
    let recorded = repo.record_tire_rotation(&rotation).unwrap();
    assert_eq!(repo.list_vehicles().unwrap()[0].latest_km.get(), 14000);
    let committed_state = repo.tire_assignments(&vehicle).unwrap();
    rotation.expected_revision = gear_life_domain::Revision::new(1).unwrap();
    rotation.km = gear_life_domain::Kilometres::new(11000).unwrap();
    assert!(matches!(
        repo.correct_tire_rotation(
            &recorded.rotation_id.0,
            recorded.revision,
            &rotation,
            "mileage"
        ),
        Err(StorageError::ChronologyConflict)
    ));
    assert_eq!(repo.tire_assignments(&vehicle).unwrap(), committed_state);
    assert_eq!(
        repo.tire_rotations(&vehicle).unwrap(),
        vec![recorded.clone()]
    );
    assert!(repo.correction_records(&vehicle).unwrap().audits.is_empty());
    rotation.expected_revision = gear_life_domain::Revision::new(1).unwrap();
    rotation.km = gear_life_domain::Kilometres::new(15000).unwrap();
    repo.correct_tire_rotation(
        &recorded.rotation_id.0,
        recorded.revision,
        &rotation,
        "mileage",
    )
    .unwrap();
    assert_eq!(repo.list_vehicles().unwrap()[0].latest_km.get(), 15000);
    let date = gear_life_domain::CivilDate::parse("2024-03-01").unwrap();
    for (index, expected) in [5000, 3000].iter().enumerate() {
        let projection = repo
            .component_projection(&state.assignments[index].vehicle_component_id.0, &date)
            .unwrap();
        assert_eq!(
            projection.latest_reading.unwrap().km.get()
                - projection.baseline.unwrap().km.unwrap().get(),
            *expected
        );
        assert!(projection.latest_service.is_none());
    }
}
