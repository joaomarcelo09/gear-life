use gear_life_domain::*;
use gear_life_repositories::Repository;
use serde::de::DeserializeOwned;
use serde_json::{json, Value};

fn request<T: DeserializeOwned>(value: Value) -> T {
    serde_json::from_value(value).unwrap()
}
fn date(value: &str) -> CivilDate {
    CivilDate::parse(value).unwrap()
}

fn catalog() -> Value {
    let mut value: Value =
        serde_json::from_str(include_str!("../../../fixtures/demo.json")).unwrap();
    let source = |id: &str, profile: &str| {
        json!({
            "source":{"sourceId":id,"title":"Test","urlOrDocumentId":id,"sectionOrPage":null,"variant":null,"conditions":null,"retrievedOn":"2024-01-01","evidenceClass":"OFFICIAL","reviewStatus":"VERIFIED","notes":null},
            "provenance":"SYNTHETIC","purpose":"OFFICIAL_SCHEDULE",
            "vehicle":{"make":"Fictício","model":"Demonstração","modelYear":2000,"engine":"Example","body":"Example","market":"Example","variant":"Example"},
            "componentId":"synthetic-component","usageProfile":profile,"publisher":null,"applicability":"Example","interpretation":"Example","limitations":"Test"
        })
    };
    value["sources"] = json!([
        source("normal-source", "NORMAL"),
        source("severe-source", "SEVERE")
    ]);
    for (index, interval, source) in [(0, 1000, "normal-source"), (1, 500, "severe-source")] {
        let rule = &mut value["rules"][index];
        rule["strategy"] = json!("OFFICIAL_INTERVAL");
        rule["intervalKm"] = json!(interval);
        rule["resetActions"] = json!(["REPLACEMENT"]);
        rule["sourceId"] = json!(source);
        rule["evidenceClass"] = json!("OFFICIAL");
        rule["reviewStatus"] = json!("VERIFIED");
    }
    let mut component = value["components"][0].clone();
    component["definition"]["componentDefinitionId"] = json!("second-component");
    value["components"].as_array_mut().unwrap().push(component);
    value
}

fn create(repository: &mut Repository, profile: &str) -> (String, Vec<String>) {
    let vehicle = repository.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":1,"nickname":"test","currentKm":100,"readingDate":"2024-02-01","usageProfile":profile})), true).unwrap().vehicle.vehicle_id.0;
    let components = repository
        .list_components(&request(json!({"vehicleId":vehicle})))
        .unwrap()
        .into_iter()
        .map(|c| c.component.vehicle_component_id.0)
        .collect();
    (vehicle, components)
}

#[test]
fn projections_follow_history_corrections_and_pinned_snapshot_after_restart() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("projection.sqlite");
    let mut repository = Repository::open(&path).unwrap();
    let mut catalog = catalog();
    repository.import_catalog(&catalog.to_string()).unwrap();
    let (vehicle, components) = create(&mut repository, "SEVERE");
    let component = &components[1];
    assert!(repository
        .set_user_reference(&request(
            json!({"vehicleComponentId":component,"lifespanKm":1000})
        ))
        .is_err());
    repository.declare_baseline(&request(json!({"vehicleComponentId":component,"purpose":"INSTALLATION","date":"2024-01-01","km":50,"precision":"APPROXIMATE"}))).unwrap();
    let before = repository
        .component_projection(component, &date("2024-02-01"))
        .unwrap();
    assert_eq!(before.tracking_state, TrackingState::Estimated);
    assert_eq!(before.reference.as_ref().unwrap().rule_id.0, "severe");
    assert_eq!(before.progress, Some(10.0));
    let bulk = repository
        .vehicle_projections(&vehicle, &date("2024-02-01"))
        .unwrap();
    assert_eq!(
        bulk.projections
            .iter()
            .find(|p| p.vehicle_component_id.0 == *component)
            .unwrap(),
        &before
    );
    let service: RecordMaintenanceResponse = repository.record_maintenance(&request(json!({"vehicleId":vehicle,"serviceDate":"2024-03-01","kilometres":200,"actions":[{"vehicleComponentId":component,"type":"REPLACEMENT","baselinePrecision":"EXACT"}]}))).unwrap();
    let after = repository
        .component_projection(component, &date("2024-03-01"))
        .unwrap();
    assert_eq!(after.progress, Some(0.0));
    assert_eq!(after.tracking_state, TrackingState::Tracked);
    repository.correct_record(&request(json!({"entityType":"MAINTENANCE_EVENT","entityId":service.event.event_id.0,"expectedRevision":0,"reason":"correct date","replacementValues":{"serviceDate":"2024-02-15","km":150,"costCents":null,"notes":null,"evidenceReference":null}}))).unwrap();
    repository
        .record_odometer(&request(
            json!({"vehicleId":vehicle,"readingDate":"2024-03-01","kilometres":200}),
        ))
        .unwrap();
    let corrected = repository
        .component_projection(component, &date("2024-03-01"))
        .unwrap();
    assert_eq!(corrected.progress, Some(10.0));
    catalog["version"] = json!(2);
    catalog["rules"][1]["version"] = json!(2);
    catalog["rules"][1]["intervalKm"] = json!(250);
    repository.import_catalog(&catalog.to_string()).unwrap();
    assert_eq!(
        repository
            .component_projection(component, &date("2024-03-01"))
            .unwrap(),
        corrected
    );
    drop(repository);
    let repository = Repository::open(&path).unwrap();
    assert_eq!(
        repository
            .component_projection(component, &date("2024-03-01"))
            .unwrap(),
        corrected
    );
}

#[test]
fn invalid_declarations_roll_back_and_unknown_component_is_independent() {
    let mut repository = Repository::open_in_memory().unwrap();
    repository.import_catalog(&catalog().to_string()).unwrap();
    let (vehicle, components) = create(&mut repository, "NORMAL");
    let unknown = &components[0];
    let official = &components[1];
    repository
        .set_user_reference(&request(
            json!({"vehicleComponentId":unknown,"lifespanKm":1000}),
        ))
        .unwrap();
    repository.declare_baseline(&request(json!({"vehicleComponentId":unknown,"purpose":"INSTALLATION","date":"2024-01-01","km":50,"precision":"APPROXIMATE"}))).unwrap();
    let result = repository
        .component_projection(unknown, &date("2024-02-01"))
        .unwrap();
    assert!(result.user_reference.is_some());
    assert_eq!(result.strategy, Strategy::TheoreticalLifespan);
    assert_eq!(result.tracking_state, TrackingState::Estimated);
    let invalid = request(
        json!({"vehicleComponentId":unknown,"purpose":"INSTALLATION","date":"2024-01-01","km":50,"precision":"EXACT"}),
    );
    assert!(repository.declare_baseline(&invalid).is_err());
    let count: u64 = repository
        .connection()
        .query_row(
            "SELECT count(*) FROM baseline_declarations WHERE component_id=?1",
            [unknown],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, 1);
    let bulk = repository
        .vehicle_projections(&vehicle, &date("2024-02-01"))
        .unwrap();
    assert_eq!(bulk.projections.len(), 2);
    assert!(bulk
        .projections
        .iter()
        .any(|p| p.vehicle_component_id.0 == *official && p.reference.is_some()));
    assert_eq!(
        repository
            .component_projection(unknown, &date("2024-02-01"))
            .unwrap(),
        result
    );
}

#[test]
fn another_template_uses_its_own_component_and_profile() {
    let mut catalog = catalog();
    let mut template = catalog["templates"][0].clone();
    template["template"]["templateId"] = json!("other-template");
    catalog["templates"].as_array_mut().unwrap().push(template);
    let mut component = catalog["components"][0].clone();
    component["definition"]["componentDefinitionId"] = json!("other-component");
    component["definition"]["templateId"] = json!("other-template");
    catalog["components"]
        .as_array_mut()
        .unwrap()
        .push(component);
    let mut repository = Repository::open_in_memory().unwrap();
    repository.import_catalog(&catalog.to_string()).unwrap();
    let vehicle = repository.create_vehicle(&request(json!({"templateId":"other-template","templateVersion":1,"nickname":"other","currentKm":100,"readingDate":"2024-02-01","usageProfile":"SEVERE"})), true).unwrap().vehicle.vehicle_id.0;
    let projections = repository
        .vehicle_projections(&vehicle, &date("2024-02-01"))
        .unwrap();
    assert_eq!(projections.projections.len(), 1);
    assert_eq!(projections.projections[0].strategy, Strategy::Unknown);
    assert!(projections.projections[0].reference.is_none());
}

#[test]
fn unsupported_numerical_evidence_does_not_hide_other_components() {
    let mut catalog = catalog();
    let mut rule = catalog["rules"][0].clone();
    rule["ruleId"] = json!("unsupported");
    rule["componentDefinitionId"] = json!("second-component");
    rule["sourceId"] = Value::Null;
    rule["reviewStatus"] = json!("DRAFT");
    catalog["rules"].as_array_mut().unwrap().push(rule);
    let mut repository = Repository::open_in_memory().unwrap();
    repository.import_catalog(&catalog.to_string()).unwrap();
    let (vehicle, components) = create(&mut repository, "NORMAL");
    repository.declare_baseline(&request(json!({"vehicleComponentId":components[0],"purpose":"INSTALLATION","date":"2024-01-01","km":50,"precision":"APPROXIMATE"}))).unwrap();
    repository.record_maintenance(&request(json!({"vehicleId":vehicle,"serviceDate":"2024-02-01","kilometres":100,"actions":[{"vehicleComponentId":components[0],"type":"INSPECTION"}]}))).unwrap();
    let results = repository
        .vehicle_projections(&vehicle, &date("2024-02-01"))
        .unwrap();
    assert_eq!(results.projections.len(), 2);
    let uncertain = repository
        .component_projection(&components[0], &date("2024-02-01"))
        .unwrap();
    assert_eq!(uncertain.schedule_state, ScheduleState::Unknown);
    assert_eq!(uncertain.tracking_state, TrackingState::Estimated);
    assert!(uncertain.latest_service.is_some());
    assert!(uncertain.latest_inspection.is_some());
    assert!(uncertain.progress.is_none());
    let supported = repository
        .component_projection(&components[1], &date("2024-02-01"))
        .unwrap();
    assert_eq!(supported.reference.unwrap().rule_id.0, "normal");
}

#[test]
fn unsupported_numerical_evidence_preserves_configured_resets() {
    for (action, action_type) in [
        ("REPLACEMENT", ActionType::Replacement),
        ("FLUID_CHANGE", ActionType::FluidChange),
    ] {
        let mut catalog = catalog();
        let mut rule = catalog["rules"][0].clone();
        rule["ruleId"] = json!("unsupported");
        rule["componentDefinitionId"] = json!("second-component");
        rule["sourceId"] = Value::Null;
        rule["reviewStatus"] = json!("DRAFT");
        rule["resetActions"] = json!([action]);
        catalog["rules"].as_array_mut().unwrap().push(rule);
        let mut repository = Repository::open_in_memory().unwrap();
        repository.import_catalog(&catalog.to_string()).unwrap();
        let (vehicle, components) = create(&mut repository, "NORMAL");
        let component = &components[0];
        repository.declare_baseline(&request(json!({"vehicleComponentId":component,"purpose":"INSTALLATION","date":"2024-02-02","km":500,"precision":"APPROXIMATE"}))).unwrap();
        repository.record_maintenance(&request(json!({"vehicleId":vehicle,"serviceDate":"2024-03-01","kilometres":1200,"actions":[{"vehicleComponentId":component,"type":action,"baselinePrecision":"EXACT"}]}))).unwrap();
        repository.record_maintenance(&request(json!({"vehicleId":vehicle,"serviceDate":"2024-04-01","kilometres":1400,"actions":[{"vehicleComponentId":component,"type":"INSPECTION"}]}))).unwrap();
        repository
            .record_odometer(&request(
                json!({"vehicleId":vehicle,"readingDate":"2024-05-01","kilometres":4000}),
            ))
            .unwrap();
        let single = repository
            .component_projection(component, &date("2024-05-01"))
            .unwrap();
        let bulk = repository
            .vehicle_projections(&vehicle, &date("2024-05-01"))
            .unwrap();
        assert_eq!(
            bulk.projections
                .iter()
                .find(|p| p.vehicle_component_id.0 == *component)
                .unwrap(),
            &single
        );
        assert_eq!(single.tracking_state, TrackingState::Tracked);
        assert_eq!(single.schedule_state, ScheduleState::Unknown);
        assert_eq!(single.evidence_class, EvidenceClass::Unknown);
        let baseline = single.schedule_baseline.unwrap();
        assert_eq!(baseline.precision, BaselinePrecision::Exact);
        assert_eq!(baseline.km.unwrap().get(), 1200);
        assert_eq!(baseline.action.unwrap().action.r#type, action_type);
        assert_eq!(single.latest_inspection.unwrap().km.get(), 1400);
        assert!(single.progress.is_none());
        assert!(single.distance_remaining_km.is_none());
        assert!(single.days_remaining.is_none());
        assert!(single.due_date.is_none());
    }
}

#[test]
fn reset_metadata_survives_later_inspection() {
    let mut repository = Repository::open_in_memory().unwrap();
    repository.import_catalog(&catalog().to_string()).unwrap();
    let (vehicle, components) = create(&mut repository, "NORMAL");
    let component = &components[1];
    repository.record_maintenance(&request(json!({"vehicleId":vehicle,"serviceDate":"2024-03-01","kilometres":200,"actions":[{"vehicleComponentId":component,"type":"REPLACEMENT","baselinePrecision":"EXACT"}]}))).unwrap();
    repository.record_maintenance(&request(json!({"vehicleId":vehicle,"serviceDate":"2024-04-01","kilometres":250,"actions":[{"vehicleComponentId":component,"type":"INSPECTION"}]}))).unwrap();
    let projection = repository
        .component_projection(component, &date("2024-04-02"))
        .unwrap();
    assert_eq!(
        projection.latest_service.unwrap().action.r#type,
        ActionType::Inspection
    );
    let baseline = projection.schedule_baseline.unwrap();
    assert_eq!(
        baseline.action.unwrap().action.r#type,
        ActionType::Replacement
    );
    assert_eq!(baseline.date.unwrap(), date("2024-03-01"));
    assert_eq!(baseline.km.unwrap().get(), 200);
    assert_eq!(projection.evidence_class, EvidenceClass::Official);
    assert!(projection.mileage_is_stale);
}

#[test]
fn unknown_placeholder_accepts_user_lifespan() {
    let mut repository = Repository::open_in_memory().unwrap();
    repository
        .import_catalog(include_str!("../../../fixtures/demo.json"))
        .unwrap();
    let (_, components) = create(&mut repository, "NORMAL");
    let component = &components[0];
    repository
        .set_user_reference(&request(
            json!({"vehicleComponentId":component,"lifespanKm":1000}),
        ))
        .unwrap();
    repository.declare_baseline(&request(json!({"vehicleComponentId":component,"purpose":"INSTALLATION","date":"2024-01-01","km":50,"precision":"APPROXIMATE"}))).unwrap();
    let projection = repository
        .component_projection(component, &date("2024-02-01"))
        .unwrap();
    assert_eq!(projection.strategy, Strategy::TheoreticalLifespan);
    assert_eq!(projection.evidence_class, EvidenceClass::UserAssumption);
    assert_eq!(projection.progress, Some(5.0));
}

#[test]
fn kilometre_only_baselines_are_validated_against_effective_observations() {
    let mut repository = Repository::open_in_memory().unwrap();
    let mut catalog = catalog();
    catalog["rules"][0]["intervalMonths"] = json!(12);
    repository.import_catalog(&catalog.to_string()).unwrap();
    let (vehicle, components) = create(&mut repository, "NORMAL");
    let component = &components[1];
    let declaration = |km| {
        request::<DeclareBaselineRequest>(
            json!({"vehicleComponentId":component,"purpose":"SERVICE","date":null,"km":km,"precision":"APPROXIMATE"}),
        )
    };
    assert!(repository.declare_baseline(&declaration(150)).is_err());
    let count: u64 = repository
        .connection()
        .query_row("SELECT count(*) FROM baseline_declarations", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(count, 0);
    let baseline = repository.declare_baseline(&declaration(50)).unwrap();
    let projection = repository
        .component_projection(component, &date("2024-02-01"))
        .unwrap();
    assert_eq!(projection.progress, Some(5.0));
    assert!(projection.partial_coverage);
    assert!(projection.source.is_some());
    assert!(projection.reference.is_some());
    assert!(repository.correct_record(&request(json!({"entityType":"BASELINE_DECLARATION","entityId":baseline.baseline_id.0,"expectedRevision":0,"reason":"correction","replacementValues":{"purpose":"SERVICE","date":null,"km":150,"precision":"APPROXIMATE","origin":"USER_DECLARATION"}}))).is_err());
    let reading = repository.correction_records(&vehicle).unwrap().readings[0]
        .reading_id
        .0
        .clone();
    assert!(repository.correct_record(&request(json!({"entityType":"ODOMETER_READING","entityId":reading,"expectedRevision":0,"reason":"correction","replacementValues":{"readingDate":"2024-02-01","km":40}}))).is_err());
    assert!(repository
        .record_odometer(&request(
            json!({"vehicleId":vehicle,"readingDate":"2024-03-01","kilometres":40})
        ))
        .is_err());
    let bulk = repository
        .vehicle_projections(&vehicle, &date("2024-02-01"))
        .unwrap();
    assert_eq!(bulk.projections.len(), 2);
    assert_eq!(
        repository
            .component_projection(component, &date("2024-02-01"))
            .unwrap(),
        projection
    );
}

#[test]
fn dated_baseline_can_precede_same_day_observation() {
    let mut repository = Repository::open_in_memory().unwrap();
    repository.import_catalog(&catalog().to_string()).unwrap();
    let (vehicle, components) = create(&mut repository, "NORMAL");
    repository.declare_baseline(&request(json!({"vehicleComponentId":components[1],"purpose":"SERVICE","date":"2024-02-01","km":50,"precision":"EXACT"}))).unwrap();
    repository
        .record_odometer(&request(
            json!({"vehicleId":vehicle,"readingDate":"2024-02-01","kilometres":150}),
        ))
        .unwrap();
    assert_eq!(
        repository
            .component_projection(&components[1], &date("2024-02-01"))
            .unwrap()
            .progress,
        Some(10.0)
    );
}

#[test]
fn future_kilometre_only_baseline_preserves_historical_evidence() {
    let mut repository = Repository::open_in_memory().unwrap();
    repository.import_catalog(&catalog().to_string()).unwrap();
    let (vehicle, components) = create(&mut repository, "NORMAL");
    let component = &components[1];
    repository.record_maintenance(&request(json!({"vehicleId":vehicle,"serviceDate":"2024-02-01","kilometres":100,"actions":[{"vehicleComponentId":component,"type":"INSPECTION"}]}))).unwrap();
    repository
        .record_odometer(&request(
            json!({"vehicleId":vehicle,"readingDate":"2024-03-01","kilometres":200}),
        ))
        .unwrap();
    repository.declare_baseline(&request(json!({"vehicleComponentId":component,"purpose":"SERVICE","date":null,"km":150,"precision":"APPROXIMATE"}))).unwrap();
    for day in ["2024-02-01", "2024-03-01"] {
        let single = repository
            .component_projection(component, &date(day))
            .unwrap();
        assert!(single.reference.is_some());
        assert!(single.source.is_some());
        assert!(single.latest_service.is_some());
        assert_eq!(
            single.progress,
            if day == "2024-02-01" { None } else { Some(5.0) }
        );
        let bulk = repository
            .vehicle_projections(&vehicle, &date(day))
            .unwrap();
        assert_eq!(
            bulk.projections
                .iter()
                .find(|p| p.vehicle_component_id.0 == *component)
                .unwrap(),
            &single
        );
    }
}

#[test]
fn upgraded_ambiguous_history_does_not_block_independent_writes() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("legacy.sqlite");
    let mut repository = Repository::open(&path).unwrap();
    repository.import_catalog(&catalog().to_string()).unwrap();
    let (vehicle, components) = create(&mut repository, "NORMAL");
    let event: RecordMaintenanceResponse = repository.record_maintenance(&request(json!({"vehicleId":vehicle,"serviceDate":"2024-03-01","kilometres":200,"actions":[{"vehicleComponentId":components[1],"type":"REPLACEMENT"}]}))).unwrap();
    let mut action = serde_json::to_value(&event.actions[0]).unwrap();
    action["actionId"] = json!("legacy-action");
    repository.connection().execute("INSERT INTO maintenance_actions (id,event_id,component_id,action_type,snapshot_id,rule_id,data,revision) SELECT 'legacy-action',event_id,component_id,action_type,snapshot_id,rule_id,?1,revision FROM maintenance_actions WHERE id=?2", rusqlite::params![action.to_string(), event.actions[0].action_id.0]).unwrap();
    repository
        .connection()
        .execute_batch(
            "DROP TABLE tire_rotation_positions; DROP TABLE tire_rotations; DROP TABLE tire_current_assignments; DROP TABLE tire_initial_assignments; DROP TABLE tire_assignment_revisions; DROP INDEX vehicle_components_vehicle_id; DROP TABLE user_references; DROP TABLE baseline_declarations; PRAGMA user_version=6;",
        )
        .unwrap();
    drop(repository);
    let mut repository = Repository::open(&path).unwrap();
    repository.declare_baseline(&request(json!({"vehicleComponentId":components[0],"purpose":"INSTALLATION","date":"2024-01-01","km":50,"precision":"APPROXIMATE"}))).unwrap();
    repository.record_maintenance(&request(json!({"vehicleId":vehicle,"serviceDate":"2024-04-01","kilometres":250,"actions":[{"vehicleComponentId":components[0],"type":"INSPECTION"}]}))).unwrap();
    repository
        .record_odometer(&request(
            json!({"vehicleId":vehicle,"readingDate":"2024-05-01","kilometres":300}),
        ))
        .unwrap();
    assert!(repository
        .record_odometer(&request(
            json!({"vehicleId":vehicle,"readingDate":"2024-06-01","kilometres":100})
        ))
        .is_err());
    assert!(repository.record_maintenance(&request(json!({"vehicleId":vehicle,"serviceDate":"2024-03-01","kilometres":200,"actions":[{"vehicleComponentId":components[1],"type":"REPLACEMENT"}]}))).is_err());
}

#[test]
fn correction_records_include_superseded_baselines_for_only_their_vehicle() {
    let mut repository = Repository::open_in_memory().unwrap();
    repository.import_catalog(&catalog().to_string()).unwrap();
    let (vehicle, components) = create(&mut repository, "SEVERE");
    let (other, _) = create(&mut repository, "SEVERE");
    let component = &components[1];
    let baseline = repository.declare_baseline(&request(json!({"vehicleComponentId":component,"purpose":"SERVICE","date":"2024-01-01","km":50,"precision":"APPROXIMATE"}))).unwrap();
    repository.record_maintenance(&request(json!({"vehicleId":vehicle,"serviceDate":"2024-03-01","kilometres":200,"actions":[{"vehicleComponentId":component,"type":"REPLACEMENT","baselinePrecision":"EXACT"}]}))).unwrap();
    let records = repository.correction_records(&vehicle).unwrap();
    assert_eq!(records.baselines.len(), 1);
    assert_eq!(records.baselines[0].baseline_id, baseline.baseline_id);
    assert!(repository
        .correction_records(&other)
        .unwrap()
        .baselines
        .is_empty());
    repository.correct_record(&request(json!({"entityType":"BASELINE_DECLARATION","entityId":baseline.baseline_id.0,"expectedRevision":0,"reason":"correction","replacementValues":{"purpose":"INSTALLATION","date":"2024-01-01","km":50,"precision":"APPROXIMATE","origin":"USER_DECLARATION"}}))).unwrap();
    let records = repository.correction_records(&vehicle).unwrap();
    assert_eq!(records.baselines[0].revision.get(), 1);
    assert_eq!(records.audits.len(), 1);
}

#[test]
fn correction_records_include_user_references_for_only_their_vehicle() {
    let mut repository = Repository::open_in_memory().unwrap();
    repository.import_catalog(&catalog().to_string()).unwrap();
    let (vehicle, components) = create(&mut repository, "SEVERE");
    let (other, _) = create(&mut repository, "SEVERE");
    let reference = repository
        .set_user_reference(&request(
            json!({"vehicleComponentId":components[0],"lifespanKm":10000}),
        ))
        .unwrap();
    let records = repository.correction_records(&vehicle).unwrap();
    assert_eq!(records.user_references.len(), 1);
    assert_eq!(
        records.user_references[0].reference_id,
        reference.reference_id
    );
    assert_eq!(
        records.user_references[0].vehicle_component_id,
        reference.vehicle_component_id
    );
    assert!(repository
        .correction_records(&other)
        .unwrap()
        .user_references
        .is_empty());
}

#[test]
fn demo_v4_oil_fluid_change_resets_both_profiles_without_changing_v3() {
    let mut repo = Repository::open_in_memory().unwrap();
    repo.import_catalog(include_str!("../../../fixtures/demo-v3.json"))
        .unwrap();
    let old = repo.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":3,"nickname":"old","currentKm":100,"readingDate":"2024-02-01","usageProfile":"NORMAL"})), true).unwrap().vehicle.vehicle_id.0;
    repo.import_catalog(include_str!("../../../fixtures/demo-v4.json"))
        .unwrap();
    for (version, vehicle, profile) in [
        (3, old, "NORMAL"),
        (4, String::new(), "NORMAL"),
        (4, String::new(), "SEVERE"),
    ] {
        let vehicle = if version == 3 {
            vehicle
        } else {
            repo.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":4,"nickname":"new","currentKm":100,"readingDate":"2024-02-01","usageProfile":profile})), true).unwrap().vehicle.vehicle_id.0
        };
        let components = repo
            .list_components(&request(json!({"vehicleId":vehicle})))
            .unwrap();
        let oil = &components
            .iter()
            .find(|c| c.component.component_definition_id.0 == "synthetic-interval")
            .unwrap()
            .component
            .vehicle_component_id
            .0;
        repo.record_maintenance(&request(json!({"vehicleId":vehicle,"serviceDate":"2024-03-01","kilometres":200,"actions":[{"vehicleComponentId":oil,"type":"FLUID_CHANGE","baselinePrecision":"EXACT"}]}))).unwrap();
        let projection = repo.component_projection(oil, &date("2024-03-01")).unwrap();
        if version == 4 {
            assert_eq!(projection.schedule_baseline.unwrap().km.unwrap().get(), 200);
        } else {
            assert!(projection.schedule_baseline.is_none());
        }
    }
}

#[test]
fn demo_v4_active_sources_match_the_template_and_keep_old_sources() {
    let old: Value = serde_json::from_str(include_str!("../../../fixtures/demo-v3.json")).unwrap();
    let new: Value = serde_json::from_str(include_str!("../../../fixtures/demo-v4.json")).unwrap();
    let template = &new["templates"][0]["template"];
    for source in old["sources"].as_array().unwrap() {
        assert!(new["sources"].as_array().unwrap().contains(source));
    }
    for rule in new["rules"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| !r["sourceId"].is_null())
    {
        let source = new["sources"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["source"]["sourceId"] == rule["sourceId"])
            .unwrap();
        for field in [
            "make",
            "model",
            "modelYear",
            "engine",
            "body",
            "market",
            "variant",
        ] {
            assert_eq!(source["vehicle"][field], template[field]);
        }
    }
}

#[test]
fn demo_v5_keeps_v4_vehicle_snapshot_and_profiles() {
    let mut repo = Repository::open_in_memory().unwrap();
    repo.import_catalog(include_str!("../../../fixtures/demo-v4.json"))
        .unwrap();
    let old = repo.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":4,"nickname":"old","currentKm":100,"readingDate":"2024-02-01","usageProfile":"NORMAL"})), true).unwrap().vehicle.vehicle_id.0;
    repo.import_catalog(include_str!("../../../fixtures/demo-v5.json"))
        .unwrap();
    let old_components = repo
        .list_components(&request(json!({"vehicleId":old})))
        .unwrap();
    assert!(old_components
        .iter()
        .all(|item| item.definition.template_version.get() == 4));
    for profile in ["NORMAL", "SEVERE"] {
        let vehicle = repo.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":5,"nickname":"new","currentKm":100,"readingDate":"2024-02-01","usageProfile":profile})), true).unwrap().vehicle.vehicle_id.0;
        let components = repo
            .list_components(&request(json!({"vehicleId":vehicle})))
            .unwrap();
        let oil = &components
            .iter()
            .find(|item| item.component.component_definition_id.0 == "synthetic-interval")
            .unwrap()
            .component
            .vehicle_component_id
            .0;
        repo.record_maintenance(&request(json!({"vehicleId":vehicle,"serviceDate":"2024-03-01","kilometres":200,"actions":[{"vehicleComponentId":oil,"type":"FLUID_CHANGE","baselinePrecision":"EXACT"}]}))).unwrap();
        assert_eq!(
            repo.component_projection(oil, &date("2024-03-01"))
                .unwrap()
                .schedule_baseline
                .unwrap()
                .km
                .unwrap()
                .get(),
            200
        );
    }
}
