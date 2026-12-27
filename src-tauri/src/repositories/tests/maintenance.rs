use gear_life_domain::{
    CivilDate, CreateVehicleRequest, ListComponentsRequest, ListMaintenanceHistoryRequest,
    RecordMaintenanceRequest, RecordOdometerRequest, Strategy,
};
use gear_life_repositories::{Repository, StorageError};
use serde_json::{json, Value};

fn request<T: serde::de::DeserializeOwned>(value: Value) -> T {
    serde_json::from_value(value).unwrap()
}

fn history(
    repository: &Repository,
    value: Value,
) -> gear_life_domain::ListMaintenanceHistoryResponse {
    repository
        .list_maintenance_history(&request::<ListMaintenanceHistoryRequest>(value))
        .unwrap()
}

#[test]
fn coolant_full_change_ties_reject_writes_and_corrections_atomically() {
    let mut repo = Repository::open_in_memory().unwrap();
    repo.import_catalog(include_str!("../../../fixtures/demo-v6.json"))
        .unwrap();
    let vehicle = repo.create_vehicle(&request(json!({"templateId":"synthetic-uno-mille-fire-2003","templateVersion":1,"nickname":"Uno","currentKm":100,"readingDate":"2024-01-01"})), true).unwrap().vehicle.vehicle_id.0;
    let components = repo
        .list_components(&request(json!({"vehicleId":vehicle})))
        .unwrap();
    let coolant = &components
        .iter()
        .find(|item| item.component.component_definition_id.0 == "synthetic-uno-coolant")
        .unwrap()
        .component
        .vehicle_component_id
        .0;
    let action = json!({"vehicleComponentId":coolant,"type":"FLUID_CHANGE"});
    let first = json!({"vehicleId":vehicle,"serviceDate":"2024-02-01","kilometres":200,"costCents":10,"actions":[action]});
    repo.record_maintenance(&request(first.clone())).unwrap();
    assert!(matches!(
        repo.record_maintenance(&request(first.clone())),
        Err(StorageError::InvalidAction)
    ));
    let mut multi = first.clone();
    multi["serviceDate"] = json!("2024-03-01");
    multi["kilometres"] = json!(300);
    multi["actions"] = json!([action, action]);
    assert!(matches!(
        repo.record_maintenance(&request(multi)),
        Err(StorageError::InvalidAction)
    ));
    assert_eq!(
        history(&repo, json!({"vehicleId":vehicle}))
            .totals
            .event_count,
        1
    );

    let mut second = first.clone();
    second["serviceDate"] = json!("2024-03-01");
    second["kilometres"] = json!(300);
    let recorded = repo.record_maintenance(&request(second)).unwrap();
    let event_correction = json!({"entityType":"MAINTENANCE_EVENT","entityId":recorded.event.event_id.0,"expectedRevision":0,"replacementValues":{"serviceDate":"2024-02-01","km":200,"costCents":10,"notes":null,"evidenceReference":null},"reason":"adjust"});
    assert!(matches!(
        repo.correct_record(&request(event_correction)),
        Err(StorageError::InvalidAction)
    ));
    let records = repo.correction_records(&vehicle).unwrap();
    assert!(records.audits.is_empty());
    assert_eq!(
        history(&repo, json!({"vehicleId":vehicle}))
            .totals
            .event_count,
        2
    );
    let latest = repo
        .component_projection(coolant, &CivilDate::parse("2024-04-01").unwrap())
        .unwrap()
        .coolant_history
        .unwrap()
        .full_change
        .unwrap();
    assert_eq!(latest.date.unwrap().as_str(), "2024-03-01");

    let top_up = json!({"vehicleId":vehicle,"serviceDate":"2024-02-01","kilometres":200,"actions":[{"vehicleComponentId":coolant,"type":"INSPECTION"}]});
    let recorded = repo.record_maintenance(&request(top_up)).unwrap();
    let correction = json!({"entityType":"MAINTENANCE_ACTION","entityId":recorded.actions[0].action_id.0,"expectedRevision":0,"replacementValues":{"vehicleComponentId":coolant,"type":"FLUID_CHANGE","findings":null,"baselinePrecision":"UNKNOWN","ruleId":null,"ruleVersion":null},"reason":"adjust"});
    assert!(matches!(
        repo.correct_record(&request(correction)),
        Err(StorageError::InvalidAction)
    ));
    let records = repo.correction_records(&vehicle).unwrap();
    assert!(records.audits.is_empty());
    let action = records
        .actions
        .iter()
        .find(|item| item.action.action_id == recorded.actions[0].action_id)
        .unwrap();
    assert_eq!(action.revision, 0);
    assert_eq!(
        action.action.r#type,
        gear_life_domain::ActionType::Inspection
    );
}

#[test]
fn coolant_partial_declarations_report_only_known_elapsed_values() {
    let mut repo = Repository::open_in_memory().unwrap();
    repo.import_catalog(include_str!("../../../fixtures/demo-v6.json"))
        .unwrap();
    for (baseline, days, km) in [
        (json!({"date":"2024-01-01","km":null}), Some(60), None),
        (json!({"date":null,"km":40}), None, Some(60)),
    ] {
        let vehicle = repo.create_vehicle(&request(json!({"templateId":"synthetic-uno-mille-fire-2003","templateVersion":1,"nickname":"Uno","currentKm":100,"readingDate":"2024-01-01"})), true).unwrap().vehicle.vehicle_id.0;
        let components = repo
            .list_components(&request(json!({"vehicleId":vehicle})))
            .unwrap();
        let coolant = &components
            .iter()
            .find(|item| item.component.component_definition_id.0 == "synthetic-uno-coolant")
            .unwrap()
            .component
            .vehicle_component_id
            .0;
        let mut declaration = json!({"vehicleComponentId":coolant,"purpose":"COOLANT_FULL_CHANGE","precision":"APPROXIMATE"});
        declaration["date"] = baseline["date"].clone();
        declaration["km"] = baseline["km"].clone();
        repo.declare_baseline(&request(declaration)).unwrap();
        let history = repo
            .component_projection(coolant, &CivilDate::parse("2024-03-01").unwrap())
            .unwrap()
            .coolant_history
            .unwrap();
        assert_eq!(history.elapsed_days, days);
        assert_eq!(history.elapsed_km, km);
        assert_eq!(
            history.full_change.unwrap().precision,
            gear_life_domain::BaselinePrecision::Approximate
        );
    }
}

#[test]
fn structured_coolant_actions_persist_and_reject_invalid_transactions() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("fluid.sqlite3");
    let mut repository = Repository::open(&path).unwrap();
    repository
        .import_catalog(include_str!("../../../fixtures/demo-v6.json"))
        .unwrap();
    let create = json!({"templateId":"synthetic-uno-mille-fire-2003","templateVersion":1,"nickname":"Uno","currentKm":100,"readingDate":"2024-01-01"});
    let vehicle = repository
        .create_vehicle(&request(create.clone()), true)
        .unwrap()
        .vehicle
        .vehicle_id
        .0;
    let other = repository
        .create_vehicle(&request(create), true)
        .unwrap()
        .vehicle
        .vehicle_id
        .0;
    let components = repository
        .list_components(&request::<ListComponentsRequest>(
            json!({"vehicleId":vehicle}),
        ))
        .unwrap();
    let component = |id: &str| {
        components
            .iter()
            .find(|item| item.component.component_definition_id.0 == id)
            .unwrap()
            .component
            .vehicle_component_id
            .0
            .clone()
    };
    let coolant = component("synthetic-uno-coolant");
    let reservoir = component("synthetic-uno-coolant-reservoir");
    let foreign = repository
        .list_components(&request::<ListComponentsRequest>(
            json!({"vehicleId":other}),
        ))
        .unwrap()
        .into_iter()
        .find(|item| item.component.component_definition_id.0 == "synthetic-uno-coolant")
        .unwrap()
        .component
        .vehicle_component_id
        .0;
    let details = json!({"operation":"FULL_CHANGE","contents":"COOLANT_WATER_MIXTURE","product":"Example","productForm":"CONCENTRATE","concentrationPercent":40.0,"concentrationBasis":"RESULTING_FILL","waterType":"DEMINERALIZED","waterDetails":"Original diluent","amount":null,"amountUnit":null,"observations":"reported","evidenceReference":"receipt","source":null,"confidence":null});
    let mut event = json!({"vehicleId":vehicle,"serviceDate":"2024-02-01","kilometres":200,"costCents":100,"actions":[{"vehicleComponentId":coolant,"type":"FLUID_CHANGE","fluidDetails":details}]});
    let recorded = repository
        .record_maintenance(&request(event.clone()))
        .unwrap();
    let mut correction = json!({"entityType":"MAINTENANCE_ACTION","entityId":recorded.actions[0].action_id.0,"expectedRevision":0,"replacementValues":{"vehicleComponentId":coolant,"type":"FLUID_CHANGE","findings":"updated","baselinePrecision":"UNKNOWN","ruleId":null,"ruleVersion":null,"fluidDetails":details},"reason":"correct product"});
    correction["replacementValues"]["fluidDetails"]["product"] = json!("Corrected");
    correction["replacementValues"]["fluidDetails"]["contents"] = json!("COOLANT_PRODUCT");
    correction["replacementValues"]["fluidDetails"]["productForm"] = json!("READY_TO_USE");
    correction["replacementValues"]["fluidDetails"]["waterType"] = json!("NOT_APPLICABLE");
    correction["replacementValues"]["fluidDetails"]["waterDetails"] = json!(null);
    let mut invalid = correction.clone();
    invalid["replacementValues"]["vehicleComponentId"] = json!(foreign);
    assert!(matches!(
        repository.correct_record(&request(invalid)),
        Err(StorageError::InvalidAction)
    ));
    let mut invalid = correction.clone();
    invalid["replacementValues"]["fluidDetails"]["concentrationPercent"] = json!(101);
    assert!(matches!(
        repository.correct_record(&request(invalid)),
        Err(StorageError::InvalidAction)
    ));
    assert!(repository
        .correction_records(&vehicle)
        .unwrap()
        .audits
        .is_empty());
    repository
        .correct_record(&request(correction.clone()))
        .unwrap();
    assert!(matches!(
        repository.correct_record(&request(correction.clone())),
        Err(StorageError::RevisionConflict)
    ));
    let audit = repository
        .correction_records(&vehicle)
        .unwrap()
        .audits
        .remove(0);
    assert_eq!(
        audit.prior_values["fluidDetails"]["product"],
        json!("Example")
    );
    assert_eq!(
        audit.new_values["fluidDetails"]["product"],
        json!("Corrected")
    );
    assert_eq!(audit.prior_values["fluidDetails"], details);
    assert_eq!(
        audit.new_values["fluidDetails"]["waterDetails"],
        json!(null)
    );
    assert_eq!(
        audit.new_values["fluidDetails"]["waterType"],
        json!("NOT_APPLICABLE")
    );
    correction["expectedRevision"] = json!(1);
    correction["replacementValues"]
        .as_object_mut()
        .unwrap()
        .remove("fluidDetails");
    let legacy: gear_life_domain::CorrectRecordRequest = request(correction.clone());
    assert!(serde_json::to_value(legacy).unwrap()["replacementValues"]
        .get("fluidDetails")
        .is_none());
    repository.correct_record(&request(correction)).unwrap();
    assert_eq!(
        serde_json::to_value(&recorded.actions[0]).unwrap()["fluidDetails"],
        details
    );
    let mut top_up = event.clone();
    top_up["actions"][0]["type"] = json!("FLUID_TOP_UP");
    top_up["actions"][0]["fluidDetails"] = json!({"operation":"TOP_UP","contents":"WATER_ONLY","product":null,"productForm":"NOT_APPLICABLE","concentrationPercent":null,"concentrationBasis":null,"waterType":"TAP","waterDetails":null,"amount":1.0,"amountUnit":"L","observations":null,"evidenceReference":null,"source":null,"confidence":null});
    repository
        .record_maintenance(&request(top_up.clone()))
        .unwrap();
    let projected = repository
        .component_projection(&coolant, &CivilDate::parse("2024-03-01").unwrap())
        .unwrap();
    let factual = projected.coolant_history.unwrap();
    assert_eq!(factual.elapsed_days, Some(29));
    assert_eq!(factual.elapsed_km, Some(0));
    assert_eq!(
        factual.full_change.unwrap().action.unwrap().action.r#type,
        gear_life_domain::ActionType::FluidChange
    );
    let mut existing = top_up.clone();
    existing["actions"][0]["type"] = json!("FLUID_EXISTING_FILL");
    existing["actions"][0]["fluidDetails"]["operation"] = json!("EXISTING_FILL");
    existing["actions"][0]["fluidDetails"]["contents"] = json!("UNKNOWN");
    existing["actions"][0]["fluidDetails"]["waterType"] = json!("UNKNOWN");
    repository.record_maintenance(&request(existing)).unwrap();
    let original_count = history(&repository, json!({"vehicleId":vehicle}))
        .totals
        .event_count;
    let mut bad = top_up.clone();
    bad["actions"] = json!([event["actions"][0].clone(), top_up["actions"][0].clone()]);
    for target in [&reservoir, &foreign] {
        bad["actions"][1]["vehicleComponentId"] = json!(target);
        assert!(matches!(
            repository.record_maintenance(&request(bad.clone())),
            Err(StorageError::InvalidAction)
        ));
    }
    bad["actions"][1]["vehicleComponentId"] = json!(coolant);
    bad["actions"][1]["fluidDetails"]["operation"] = json!("FULL_CHANGE");
    assert!(matches!(
        repository.record_maintenance(&request(bad.clone())),
        Err(StorageError::InvalidAction)
    ));
    bad["actions"][1]["fluidDetails"] = details.clone();
    bad["actions"][1]["type"] = json!("FLUID_CHANGE");
    bad["actions"][1]["fluidDetails"]["concentrationPercent"] = json!(101);
    assert!(matches!(
        repository.record_maintenance(&request(bad)),
        Err(StorageError::InvalidAction)
    ));
    assert_eq!(
        history(&repository, json!({"vehicleId":vehicle}))
            .totals
            .event_count,
        original_count
    );
    event["actions"][0]
        .as_object_mut()
        .unwrap()
        .remove("fluidDetails");
    event["serviceDate"] = json!("2024-03-01");
    repository.record_maintenance(&request(event)).unwrap();
    drop(repository);
    let repository = Repository::open(&path).unwrap();
    let entries = history(&repository, json!({"vehicleId":vehicle})).entries;
    assert!(entries
        .iter()
        .flat_map(|entry| &entry.actions)
        .any(|action| action.fluid_details.is_none()));
    assert!(entries
        .iter()
        .flat_map(|entry| &entry.actions)
        .any(
            |action| serde_json::to_value(&action.fluid_details).unwrap()["product"] == "Corrected"
        ));
    assert!(entries
        .iter()
        .flat_map(|entry| &entry.actions)
        .any(
            |action| serde_json::to_value(&action.fluid_details).unwrap()
                == top_up["actions"][0]["fluidDetails"]
        ));
}

#[test]
fn maintenance_is_atomic_filtered_and_persistent() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.sqlite3");
    let mut repository = Repository::open(&path).unwrap();
    let mut catalog: Value =
        serde_json::from_str(include_str!("../../../fixtures/demo.json")).unwrap();
    let mut component = catalog["components"][0].clone();
    component["definition"]["componentDefinitionId"] = json!("synthetic-second");
    component["definition"]["meshIds"] = json!(["synthetic-mesh-second"]);
    catalog["components"]
        .as_array_mut()
        .unwrap()
        .push(component);
    repository.import_catalog(&catalog.to_string()).unwrap();
    let create: CreateVehicleRequest = request(
        json!({"templateId":"synthetic-fictional-template","templateVersion":1,"nickname":"test","currentKm":100,"readingDate":"2024-02-01"}),
    );
    let vehicle = repository
        .create_vehicle(&create, true)
        .unwrap()
        .vehicle
        .vehicle_id
        .0;
    let other = repository
        .create_vehicle(&create, true)
        .unwrap()
        .vehicle
        .vehicle_id
        .0;
    let components = repository
        .list_components(&request::<ListComponentsRequest>(
            json!({"vehicleId":vehicle}),
        ))
        .unwrap();
    let first = &components[0].component.vehicle_component_id.0;
    let second = &components[1].component.vehicle_component_id.0;
    let foreign = repository
        .list_components(&request::<ListComponentsRequest>(
            json!({"vehicleId":other}),
        ))
        .unwrap()[0]
        .component
        .vehicle_component_id
        .0
        .clone();
    let event = json!({"vehicleId":vehicle,"serviceDate":"2024-03-01","kilometres":120,"costCents":500,"evidenceReference":"receipt","actions":[{"vehicleComponentId":first,"type":"REPLACEMENT","baselinePrecision":"EXACT","findings":"worn"},{"vehicleComponentId":second,"type":"INSPECTION","baselinePrecision":"APPROXIMATE"}]});
    let recorded = repository
        .record_maintenance(&request::<RecordMaintenanceRequest>(event.clone()))
        .unwrap();
    assert_eq!(recorded.actions.len(), 2);
    assert_eq!(recorded.actions[0].rule_version.unwrap().get(), 1);
    assert_eq!(recorded.actions[0].rule_id.as_ref().unwrap().0, "normal");
    assert!(recorded.actions[1].rule_id.is_none());
    let mut bad = event.clone();
    bad["actions"][1]["vehicleComponentId"] = json!(foreign);
    assert!(matches!(
        repository.record_maintenance(&request(bad)),
        Err(StorageError::InvalidAction)
    ));
    let mut empty = event.clone();
    empty["actions"] = json!([]);
    assert!(repository.record_maintenance(&request(empty)).is_err());
    let mut invalid_rule = event.clone();
    invalid_rule["actions"][0]["ruleId"] = json!("normal");
    invalid_rule["actions"][0]["ruleVersion"] = json!(2);
    assert!(repository
        .record_maintenance(&request(invalid_rule))
        .is_err());
    let mut severe = event.clone();
    severe["actions"][1]["vehicleComponentId"] = json!(first);
    severe["actions"][1]["ruleId"] = json!("severe");
    severe["actions"][1]["ruleVersion"] = json!(1);
    assert!(matches!(
        repository.record_maintenance(&request(severe)),
        Err(StorageError::InvalidAction)
    ));
    assert_eq!(
        history(&repository, json!({"vehicleId":vehicle}))
            .totals
            .event_count,
        1
    );
    let mut earlier = event.clone();
    earlier["serviceDate"] = json!("2024-02-15");
    earlier["kilometres"] = json!(121);
    assert!(matches!(
        repository.record_maintenance(&request(earlier)),
        Err(StorageError::ChronologyConflict)
    ));
    let reading: RecordOdometerRequest =
        request(json!({"vehicleId":vehicle,"readingDate":"2024-04-01","kilometres":119}));
    assert!(matches!(
        repository.record_odometer(&reading),
        Err(StorageError::ChronologyConflict)
    ));
    let mut zero = event.clone();
    zero["actions"][0]["type"] = json!("FLUID_CHANGE");
    zero["actions"][1]["type"] = json!("REPAIR");
    zero["serviceDate"] = json!("2024-04-01");
    zero["kilometres"] = json!(130);
    zero["costCents"] = json!(0);
    repository
        .record_maintenance(&request(zero.clone()))
        .unwrap();
    zero["actions"][1]["type"] = json!("LUBRICATION");
    zero["serviceDate"] = json!("2024-05-01");
    zero["kilometres"] = json!(140);
    zero["costCents"] = Value::Null;
    repository.record_maintenance(&request(zero)).unwrap();
    let all = history(
        &repository,
        json!({"vehicleId":vehicle,"pagination":{"offset":1,"limit":1}}),
    );
    assert_eq!(all.totals.event_count, 3);
    assert_eq!(all.totals.cost_cents.get(), 500);
    assert_eq!(all.totals.events_with_cost, 2);
    assert_eq!(all.entries.len(), 1);
    assert_eq!(all.entries[0].event.service_date.as_str(), "2024-04-01");
    assert_eq!(
        repository.get_vehicle(&vehicle).unwrap().latest_km.get(),
        140
    );
    let none = history(
        &repository,
        json!({"vehicleId":vehicle,"componentId":first,"actionType":"INSPECTION"}),
    );
    assert_eq!(none.totals.event_count, 0);
    let selected = history(
        &repository,
        json!({"vehicleId":vehicle,"componentId":second,"actionType":"INSPECTION","fromDate":"2024-03-01","toDate":"2024-03-01"}),
    );
    assert_eq!(selected.totals.event_count, 1);
    assert_eq!(selected.entries[0].actions.len(), 2);
    assert_eq!(selected.totals.cost_cents.get(), 500);
    catalog["version"] = json!(2);
    catalog["templates"][0]["template"]["version"] = json!(2);
    for component in catalog["components"].as_array_mut().unwrap() {
        component["definition"]["templateVersion"] = json!(2);
    }
    repository.import_catalog(&catalog.to_string()).unwrap();
    drop(repository);
    let repository = Repository::open(&path).unwrap();
    let reopened = history(
        &repository,
        json!({"vehicleId":vehicle,"fromDate":"2024-03-01","toDate":"2024-03-01"}),
    );
    assert_eq!(reopened.entries[0].event, recorded.event);
    assert_eq!(reopened.entries[0].actions, recorded.actions);
}

#[test]
fn rule_selection_uses_the_vehicle_profile_and_snapshot() {
    let mut repository = Repository::open_in_memory().unwrap();
    let mut catalog: Value =
        serde_json::from_str(include_str!("../../../fixtures/demo.json")).unwrap();
    repository.import_catalog(&catalog.to_string()).unwrap();
    let create: CreateVehicleRequest = request(
        json!({"templateId":"synthetic-fictional-template","templateVersion":1,"nickname":"test","currentKm":100,"readingDate":"2024-01-01","usageProfile":"SEVERE"}),
    );
    let vehicle = repository
        .create_vehicle(&create, true)
        .unwrap()
        .vehicle
        .vehicle_id
        .0;
    let component = repository
        .list_components(&request::<ListComponentsRequest>(
            json!({"vehicleId":vehicle}),
        ))
        .unwrap()[0]
        .component
        .vehicle_component_id
        .0
        .clone();
    catalog["version"] = json!(2);
    catalog["templates"][0]["template"]["version"] = json!(2);
    catalog["components"][0]["definition"]["templateVersion"] = json!(2);
    catalog["rules"][1]["version"] = json!(2);
    repository.import_catalog(&catalog.to_string()).unwrap();
    let mut event = json!({"vehicleId":vehicle,"serviceDate":"2024-01-02","kilometres":100,"actions":[{"vehicleComponentId":component,"type":"INSPECTION"}]});
    let recorded = repository
        .record_maintenance(&request(event.clone()))
        .unwrap();
    assert_eq!(recorded.actions[0].rule_id.as_ref().unwrap().0, "severe");
    assert_eq!(recorded.actions[0].rule_version.unwrap().get(), 1);
    event["actions"][0]["ruleId"] = json!("severe");
    event["actions"][0]["ruleVersion"] = json!(1);
    repository
        .record_maintenance(&request(event.clone()))
        .unwrap();
    event["actions"][0]["ruleVersion"] = json!(2);
    assert!(matches!(
        repository.record_maintenance(&request(event)),
        Err(StorageError::InvalidAction)
    ));
}

#[test]
fn services_and_readings_validate_every_observation() {
    let mut repository = Repository::open_in_memory().unwrap();
    repository
        .import_catalog(include_str!("../../../fixtures/demo.json"))
        .unwrap();
    let create: CreateVehicleRequest = request(
        json!({"templateId":"synthetic-fictional-template","templateVersion":1,"nickname":"test","currentKm":100,"readingDate":"2024-01-01"}),
    );
    for first_is_service in [true, false] {
        let vehicle = repository
            .create_vehicle(&create, true)
            .unwrap()
            .vehicle
            .vehicle_id
            .0;
        let component = repository
            .list_components(&request::<ListComponentsRequest>(
                json!({"vehicleId":vehicle}),
            ))
            .unwrap()[0]
            .component
            .vehicle_component_id
            .0
            .clone();
        let service = |date: &str, km| {
            request::<RecordMaintenanceRequest>(
                json!({"vehicleId":vehicle,"serviceDate":date,"kilometres":km,"actions":[{"vehicleComponentId":component,"type":"INSPECTION"}]}),
            )
        };
        let reading = |date: &str, km| {
            request::<RecordOdometerRequest>(
                json!({"vehicleId":vehicle,"readingDate":date,"kilometres":km}),
            )
        };
        if first_is_service {
            repository
                .record_maintenance(&service("2024-01-03", 1200))
                .unwrap();
            repository
                .record_odometer(&reading("2024-01-03", 1600))
                .unwrap();
        } else {
            repository
                .record_odometer(&reading("2024-01-03", 1200))
                .unwrap();
            repository
                .record_maintenance(&service("2024-01-03", 1600))
                .unwrap();
        }
        assert!(matches!(
            repository.record_maintenance(&service("2024-01-02", 1400)),
            Err(StorageError::ChronologyConflict)
        ));
        assert!(matches!(
            repository.record_odometer(&reading("2024-01-02", 1400)),
            Err(StorageError::ChronologyConflict)
        ));
        assert!(matches!(
            repository.record_maintenance(&service("2024-01-03", 900)),
            Err(StorageError::ChronologyConflict)
        ));
        assert!(matches!(
            repository.record_odometer(&reading("2024-01-03", 900)),
            Err(StorageError::ChronologyConflict)
        ));
        repository
            .record_maintenance(&service("2024-01-02", 1200))
            .unwrap();
        repository
            .record_odometer(&reading("2024-01-03", 1600))
            .unwrap();
        assert_eq!(
            repository.get_vehicle(&vehicle).unwrap().latest_km.get(),
            1600
        );
        assert_eq!(
            history(&repository, json!({"vehicleId":vehicle}))
                .totals
                .event_count,
            2
        );
    }
}

#[test]
fn populated_schema_four_upgrades_and_reopens() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("old.sqlite3");
    let mut repository = Repository::open(&path).unwrap();
    repository
        .import_catalog(include_str!("../../../fixtures/demo.json"))
        .unwrap();
    let create: CreateVehicleRequest = request(
        json!({"templateId":"synthetic-fictional-template","templateVersion":1,"nickname":"test","currentKm":100,"readingDate":"2024-02-01"}),
    );
    let vehicle = repository
        .create_vehicle(&create, true)
        .unwrap()
        .vehicle
        .vehicle_id
        .0;
    repository
        .connection()
        .execute_batch(
            "DROP TABLE tire_rotation_positions; DROP TABLE tire_rotations; DROP TABLE tire_current_assignments; DROP TABLE tire_initial_assignments; DROP TABLE tire_assignment_revisions; DROP INDEX vehicle_components_vehicle_id; DROP TABLE user_references; DROP TABLE baseline_declarations; DROP TABLE correction_audits; DROP TABLE maintenance_actions; DROP TABLE maintenance_events; PRAGMA user_version=4;",
        )
        .unwrap();
    drop(repository);
    let repository = Repository::open(&path).unwrap();
    assert_eq!(
        repository.get_vehicle(&vehicle).unwrap().latest_km.get(),
        100
    );
    drop(repository);
    assert_eq!(
        Repository::open(&path)
            .unwrap()
            .get_vehicle(&vehicle)
            .unwrap()
            .latest_km
            .get(),
        100
    );
}

#[test]
fn corrections_are_atomic_revisioned_and_persisted() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("corrections.sqlite3");
    let mut repo = Repository::open(&path).unwrap();
    repo.import_catalog(include_str!("../../../fixtures/demo.json"))
        .unwrap();
    let vehicle = repo.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":1,"nickname":"test","currentKm":100,"readingDate":"2024-01-01"})), true).unwrap().vehicle.vehicle_id.0;
    let other = repo.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":1,"nickname":"other","currentKm":100,"readingDate":"2024-01-01"})), true).unwrap().vehicle.vehicle_id.0;
    let component = repo
        .list_components(&request(json!({"vehicleId":vehicle})))
        .unwrap()[0]
        .component
        .vehicle_component_id
        .0
        .clone();
    let foreign = repo
        .list_components(&request(json!({"vehicleId":other})))
        .unwrap()[0]
        .component
        .vehicle_component_id
        .0
        .clone();
    let reading = repo
        .record_odometer(&request(
            json!({"vehicleId":vehicle,"readingDate":"2024-02-01","kilometres":500}),
        ))
        .unwrap()
        .0;
    assert!(repo
        .record_odometer(&request(
            json!({"vehicleId":vehicle,"readingDate":"2024-03-01","kilometres":200})
        ))
        .is_err());
    let mut correction = json!({"entityType":"ODOMETER_READING","entityId":reading.reading_id.0,"expectedRevision":0,"replacementValues":{"readingDate":"2024-02-02","km":200},"reason":"mistyped"});
    assert!(repo.correct_record(&request(correction.clone())).is_ok());
    assert!(matches!(
        repo.correct_record(&request(correction.clone())),
        Err(StorageError::RevisionConflict)
    ));
    correction["expectedRevision"] = json!(1);
    correction["reason"] = json!(" ");
    assert!(repo.correct_record(&request(correction.clone())).is_err());
    correction["reason"] = json!("wrong");
    correction["replacementValues"]["km"] = json!(50);
    assert!(matches!(
        repo.correct_record(&request(correction)),
        Err(StorageError::ChronologyConflict)
    ));
    let event = repo.record_maintenance(&request(json!({"vehicleId":vehicle,"serviceDate":"2024-03-01","kilometres":300,"costCents":500,"actions":[{"vehicleComponentId":component,"type":"INSPECTION"}]}))).unwrap();
    repo.correct_record(&request(json!({"entityType":"MAINTENANCE_EVENT","entityId":event.event.event_id.0,"expectedRevision":0,"replacementValues":{"serviceDate":"2024-03-02","km":310,"costCents":0,"notes":"corrected","evidenceReference":null},"reason":"receipt"}))).unwrap();
    let mut action = json!({"entityType":"MAINTENANCE_ACTION","entityId":event.actions[0].action_id.0,"expectedRevision":0,"replacementValues":{"vehicleComponentId":foreign,"type":"REPAIR","findings":"fixed","baselinePrecision":"EXACT","ruleId":null,"ruleVersion":null},"reason":"wrong action"});
    assert!(matches!(
        repo.correct_record(&request(action.clone())),
        Err(StorageError::InvalidAction)
    ));
    action["replacementValues"]["vehicleComponentId"] = json!(component);
    let mut mismatch = action.clone();
    mismatch["replacementValues"]["ruleId"] = json!("wrong");
    mismatch["replacementValues"]["ruleVersion"] = json!(1);
    assert!(repo.correct_record(&request(mismatch)).is_err());
    let snapshot = repo.correction_records(&vehicle).unwrap().actions.remove(0);
    assert_eq!(snapshot.revision, 0);
    assert_eq!(snapshot.action.findings, None);
    repo.correct_record(&request(action.clone())).unwrap();
    assert!(matches!(
        repo.correct_record(&request(action)),
        Err(StorageError::RevisionConflict)
    ));
    let latest = repo.correction_records(&vehicle).unwrap().actions.remove(0);
    assert_eq!(latest.revision, 1);
    assert_eq!(latest.action.findings.as_deref(), Some("fixed"));
    let corrected = history(&repo, json!({"vehicleId":vehicle}));
    assert!(corrected.entries[0].actions[0].rule_id.is_some());
    let audits = repo.correction_records(&vehicle).unwrap().audits;
    assert_eq!(audits[0].new_values["ruleId"], json!("normal"));
    assert_eq!(repo.correction_records(&vehicle).unwrap().audits.len(), 3);
    assert_eq!(repo.correction_records(&other).unwrap().audits.len(), 0);
    assert!(repo
        .connection()
        .execute("DELETE FROM correction_audits", [])
        .is_err());
    drop(repo);
    let repo = Repository::open(&path).unwrap();
    let history = history(&repo, json!({"vehicleId":vehicle}));
    assert_eq!(history.entries[0].event.cost_cents.unwrap().get(), 0);
    assert_eq!(history.entries[0].event.service_date.as_str(), "2024-03-02");
    assert_eq!(
        serde_json::to_value(&history.entries[0].actions[0]).unwrap()["type"],
        "REPAIR"
    );
    assert_eq!(repo.get_vehicle(&vehicle).unwrap().latest_km.get(), 310);
    assert_eq!(repo.correction_records(&vehicle).unwrap().audits.len(), 3);
}

#[test]
fn populated_schema_five_upgrades_and_reopens() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("schema-five.sqlite3");
    let mut repo = Repository::open(&path).unwrap();
    repo.import_catalog(include_str!("../../../fixtures/demo.json"))
        .unwrap();
    let vehicle = repo.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":1,"nickname":"test","currentKm":100,"readingDate":"2024-01-01"})), true).unwrap().vehicle.vehicle_id.0;
    let component = repo
        .list_components(&request(json!({"vehicleId":vehicle})))
        .unwrap()[0]
        .component
        .vehicle_component_id
        .0
        .clone();
    repo.record_maintenance(&request(json!({"vehicleId":vehicle,"serviceDate":"2024-02-01","kilometres":200,"actions":[{"vehicleComponentId":component,"type":"INSPECTION"}]}))).unwrap();
    repo.connection().execute_batch("DROP TABLE tire_rotation_positions; DROP TABLE tire_rotations; DROP TABLE tire_current_assignments; DROP TABLE tire_initial_assignments; DROP TABLE tire_assignment_revisions; DROP INDEX vehicle_components_vehicle_id; DROP TABLE user_references; DROP TABLE baseline_declarations; DROP TABLE correction_audits; ALTER TABLE maintenance_actions DROP COLUMN revision; PRAGMA user_version=5;").unwrap();
    drop(repo);
    let repo = Repository::open(&path).unwrap();
    assert_eq!(
        history(&repo, json!({"vehicleId":vehicle}))
            .totals
            .event_count,
        1
    );
    assert_eq!(
        repo.correction_records(&vehicle).unwrap().actions[0].revision,
        0
    );
    drop(repo);
    assert_eq!(
        Repository::open(&path)
            .unwrap()
            .get_vehicle(&vehicle)
            .unwrap()
            .latest_km
            .get(),
        200
    );
}

#[test]
fn demo_upgrade_preserves_existing_vehicles_and_supports_multi_action_service() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("demo.sqlite3");
    let mut repository = Repository::open(&path).unwrap();
    repository
        .import_catalog(include_str!("../../../fixtures/demo.json"))
        .unwrap();
    let old = repository.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":1,"nickname":"old","currentKm":100,"readingDate":"2024-01-01"})), true).unwrap().vehicle.vehicle_id.0;
    repository
        .import_catalog(include_str!("../../../fixtures/demo-v2.json"))
        .unwrap();
    repository
        .import_catalog(include_str!("../../../fixtures/demo-v2.json"))
        .unwrap();
    let new = repository.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":2,"nickname":"new","currentKm":100,"readingDate":"2024-01-01"})), true).unwrap().vehicle.vehicle_id.0;
    let old_components = repository
        .list_components(&request(json!({"vehicleId":old})))
        .unwrap();
    let components = repository
        .list_components(&request(json!({"vehicleId":new})))
        .unwrap();
    assert_eq!(old_components.len(), 1);
    assert_eq!(components.len(), 2);
    let first = &components[0].component.vehicle_component_id.0;
    let second = &components[1].component.vehicle_component_id.0;
    repository.record_maintenance(&request(json!({"vehicleId":new,"serviceDate":"2024-02-01","kilometres":120,"costCents":0,"actions":[{"vehicleComponentId":first,"type":"INSPECTION"},{"vehicleComponentId":second,"type":"REPAIR"}]}))).unwrap();
    drop(repository);
    let repository = Repository::open(&path).unwrap();
    let result = history(&repository, json!({"vehicleId":new}));
    assert_eq!(result.entries.len(), 1);
    assert_eq!(result.entries[0].actions.len(), 2);
    assert_eq!(result.totals.events_with_cost, 1);
    assert_eq!(
        repository
            .list_components(&request(json!({"vehicleId":old})))
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn demo_v3_upgrade_keeps_old_vehicles_and_adds_fictional_examples() {
    let mut repo = Repository::open_in_memory().unwrap();
    repo.import_catalog(include_str!("../../../fixtures/demo-v2.json"))
        .unwrap();
    let old = repo.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":2,"nickname":"old","currentKm":100,"readingDate":"2024-01-01","usageProfile":"NORMAL"})), true).unwrap().vehicle.vehicle_id.0;
    repo.import_catalog(include_str!("../../../fixtures/demo-v3.json"))
        .unwrap();
    repo.import_catalog(include_str!("../../../fixtures/demo-v3.json"))
        .unwrap();
    let new = repo.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":3,"nickname":"new","currentKm":100,"readingDate":"2024-01-01","usageProfile":"NORMAL"})), true).unwrap().vehicle.vehicle_id.0;
    let old_projections = repo
        .vehicle_projections(&old, &CivilDate::parse("2024-02-01").unwrap())
        .unwrap();
    let new_projections = repo
        .vehicle_projections(&new, &CivilDate::parse("2024-02-01").unwrap())
        .unwrap();
    assert_eq!(old_projections.projections.len(), 2);
    assert!(new_projections
        .projections
        .iter()
        .any(|p| p.strategy == Strategy::Unknown));
    assert!(new_projections
        .projections
        .iter()
        .any(|p| p.strategy == Strategy::OfficialInterval));
    assert!(new_projections
        .projections
        .iter()
        .any(|p| p.strategy == Strategy::Inspection));
}

#[test]
fn demo_v4_upgrade_keeps_pinned_components_and_fictional_profiles() {
    let mut repo = Repository::open_in_memory().unwrap();
    repo.import_catalog(include_str!("../../../fixtures/demo-v3.json"))
        .unwrap();
    let old = repo.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":3,"nickname":"old","currentKm":100,"readingDate":"2024-01-01","usageProfile":"NORMAL"})), true).unwrap().vehicle.vehicle_id.0;
    repo.import_catalog(include_str!("../../../fixtures/demo-v4.json"))
        .unwrap();
    repo.import_catalog(include_str!("../../../fixtures/demo-v4.json"))
        .unwrap();
    let new = repo.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":4,"nickname":"new","currentKm":100,"readingDate":"2024-01-01","usageProfile":"SEVERE"})), true).unwrap().vehicle.vehicle_id.0;
    assert_eq!(
        repo.list_components(&request(json!({"vehicleId":old})))
            .unwrap()
            .len(),
        4
    );
    assert_eq!(
        repo.list_components(&request(json!({"vehicleId":new})))
            .unwrap()
            .len(),
        10
    );
    let projections = repo
        .vehicle_projections(&new, &CivilDate::parse("2024-02-01").unwrap())
        .unwrap();
    assert!(projections
        .projections
        .iter()
        .any(|p| p.strategy == Strategy::OfficialInterval));
    assert!(projections
        .projections
        .iter()
        .any(|p| p.strategy == Strategy::Inspection));
}

#[test]
fn measurements_are_atomic_audited_and_survive_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("measurements.sqlite3");
    let mut repo = Repository::open(&path).unwrap();
    repo.import_catalog(include_str!("../../../fixtures/demo.json"))
        .unwrap();
    let vehicle = repo.create_vehicle(&request(json!({"templateId":"synthetic-fictional-template","templateVersion":1,"nickname":"test","currentKm":100,"readingDate":"2024-02-01"})), true).unwrap().vehicle.vehicle_id.0;
    let component = repo
        .list_components(&request(json!({"vehicleId":vehicle})))
        .unwrap()[0]
        .component
        .vehicle_component_id
        .0
        .clone();
    let measurement = json!({"testName":"test","method":"method","value":1.5,"unit":"unit","conditions":"ambient","evidenceReference":"report","confidence":"UNKNOWN","group":"g","fillPeriod":"f","additions":"none"});
    let mut input = json!({"vehicleId":vehicle,"serviceDate":"2024-03-01","kilometres":120,"actions":[{"vehicleComponentId":component,"type":"INSPECTION","findings":"observed","measurement":measurement}]});
    let event = repo.record_maintenance(&request(input.clone())).unwrap();
    input["actions"][0]["measurement"]["unit"] = json!("");
    assert!(repo.record_maintenance(&request(input)).is_err());
    assert_eq!(
        history(&repo, json!({"vehicleId":vehicle}))
            .totals
            .event_count,
        1
    );
    let mut correction = json!({"entityType":"MAINTENANCE_ACTION","entityId":event.actions[0].action_id.0,"expectedRevision":0,"replacementValues":{"vehicleComponentId":component,"type":"INSPECTION","findings":"corrected","baselinePrecision":"UNKNOWN","ruleId":null,"ruleVersion":null,"measurement":measurement},"reason":"transcription"});
    correction["replacementValues"]["measurement"]["value"] = json!(2.0);
    repo.correct_record(&request(correction.clone())).unwrap();
    assert!(matches!(
        repo.correct_record(&request(correction)),
        Err(StorageError::RevisionConflict)
    ));
    let records = repo.correction_records(&vehicle).unwrap();
    assert_eq!(
        records.audits[0].prior_values["measurement"]["value"],
        json!(1.5)
    );
    assert_eq!(
        records.audits[0].new_values["measurement"]["value"],
        json!(2.0)
    );
    drop(repo);
    let repo = Repository::open(&path).unwrap();
    assert_eq!(
        history(&repo, json!({"vehicleId":vehicle})).entries[0].actions[0]
            .measurement
            .as_ref()
            .unwrap()
            .value,
        2.0
    );
}

#[test]
fn coolant_comparisons_are_owned_revised_and_transactional() {
    use gear_life_domain::{CoolantReference, IntervalKm};
    let mut repo = Repository::open_in_memory().unwrap();
    repo.import_catalog(include_str!("../../../fixtures/demo-v6.json"))
        .unwrap();
    let vehicle = repo.create_vehicle(&request(json!({"templateId":"synthetic-uno-mille-fire-2003","templateVersion":1,"nickname":"Uno","currentKm":100,"readingDate":"2024-01-01"})), true).unwrap().vehicle.vehicle_id.0;
    let components = repo
        .list_components(&request(json!({"vehicleId":vehicle})))
        .unwrap();
    let component = &components
        .iter()
        .find(|item| item.component.component_definition_id.0 == "synthetic-uno-coolant")
        .unwrap()
        .component
        .vehicle_component_id;
    let reference = CoolantReference {
        name: "Plan".into(),
        vehicle_component_id: component.clone(),
        interval_km: Some(IntervalKm::new(10000).unwrap()),
        interval_months: None,
    };
    assert!(repo
        .create_coolant_comparison(&vehicle, reference.clone(), "")
        .is_err());
    assert!(repo
        .coolant_comparisons(&vehicle, &component.0)
        .unwrap()
        .is_empty());
    repo.declare_baseline(&request(json!({"vehicleComponentId":component,"purpose":"COOLANT_FULL_CHANGE","precision":"EXACT","date":"2024-01-01","km":100}))).unwrap();
    let mut oversized = reference.clone();
    oversized.interval_months = Some(gear_life_domain::IntervalMonths::new(100000).unwrap());
    assert!(repo
        .create_coolant_comparison(&vehicle, oversized, "invalid")
        .is_err());
    let created = repo
        .create_coolant_comparison(&vehicle, reference.clone(), "create")
        .unwrap();
    let records = repo.correction_records(&vehicle).unwrap();
    assert_eq!(
        records.audits[0].entity_type,
        gear_life_domain::EntityType::CoolantComparison
    );
    assert!(records.audits[0].prior_values.is_null());
    assert_eq!(
        serde_json::from_value::<gear_life_domain::StoredCoolantComparison>(
            records.audits[0].new_values.clone()
        )
        .unwrap(),
        created
    );
    assert!(repo.coolant_comparisons("other", &component.0).is_err());
    assert!(repo
        .update_coolant_comparison(
            &vehicle,
            &component.0,
            &created.id,
            1,
            reference.clone(),
            "edit"
        )
        .is_err());
    let updated = repo
        .update_coolant_comparison(&vehicle, &component.0, &created.id, 0, reference, "edit")
        .unwrap();
    assert_eq!(updated.revision, 1);
    let records = repo.correction_records(&vehicle).unwrap();
    assert_eq!(
        serde_json::from_value::<gear_life_domain::StoredCoolantComparison>(
            records.audits[0].prior_values.clone()
        )
        .unwrap(),
        created
    );
    assert_eq!(
        serde_json::from_value::<gear_life_domain::StoredCoolantComparison>(
            records.audits[0].new_values.clone()
        )
        .unwrap(),
        updated
    );
    assert_eq!(
        repo.coolant_projection(
            &vehicle,
            &component.0,
            &CivilDate::parse("2024-03-01").unwrap()
        )
        .unwrap()
        .comparisons
        .len(),
        1
    );
    assert!(repo
        .remove_coolant_comparison(&vehicle, &component.0, &created.id, 0, "remove")
        .is_err());
    repo.remove_coolant_comparison(&vehicle, &component.0, &created.id, 1, "remove")
        .unwrap();
    let records = repo.correction_records(&vehicle).unwrap();
    assert_eq!(
        serde_json::from_value::<gear_life_domain::StoredCoolantComparison>(
            records.audits[0].prior_values.clone()
        )
        .unwrap(),
        updated
    );
    assert!(records.audits[0].new_values.is_null());
    assert!(repo
        .coolant_comparisons(&vehicle, &component.0)
        .unwrap()
        .is_empty());
}

#[test]
fn coolant_comparisons_survive_restart_and_failed_audit_rolls_back() {
    use gear_life_domain::{CoolantReference, IntervalKm};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("coolant.sqlite");
    let mut repo = Repository::open(&path).unwrap();
    repo.import_catalog(include_str!("../../../fixtures/demo-v6.json"))
        .unwrap();
    let vehicle = repo.create_vehicle(&request(json!({"templateId":"synthetic-uno-mille-fire-2003","templateVersion":1,"nickname":"Uno","currentKm":100,"readingDate":"2024-01-01"})), true).unwrap().vehicle.vehicle_id.0;
    let components = repo
        .list_components(&request(json!({"vehicleId":vehicle})))
        .unwrap();
    let component = components
        .iter()
        .find(|item| item.component.component_definition_id.0 == "synthetic-uno-coolant")
        .unwrap()
        .component
        .vehicle_component_id
        .clone();
    let reference = CoolantReference {
        name: "Plan".into(),
        vehicle_component_id: component.clone(),
        interval_km: Some(IntervalKm::new(10000).unwrap()),
        interval_months: None,
    };
    let saved = repo
        .create_coolant_comparison(&vehicle, reference.clone(), "create")
        .unwrap();
    drop(repo);
    let mut repo = Repository::open(&path).unwrap();
    assert_eq!(repo.correction_records(&vehicle).unwrap().audits.len(), 1);
    assert_eq!(
        repo.coolant_comparisons(&vehicle, &component.0).unwrap(),
        vec![saved.clone()]
    );
    assert!(repo
        .update_coolant_comparison(&vehicle, &component.0, &saved.id, 0, reference, "")
        .is_err());
    assert!(repo
        .remove_coolant_comparison(&vehicle, &component.0, &saved.id, 0, "")
        .is_err());
    assert_eq!(
        repo.coolant_comparisons(&vehicle, &component.0).unwrap(),
        vec![saved.clone()]
    );
    let updated = repo
        .update_coolant_comparison(
            &vehicle,
            &component.0,
            &saved.id,
            0,
            saved.reference.clone(),
            "edit",
        )
        .unwrap();
    repo.remove_coolant_comparison(
        &vehicle,
        &component.0,
        &saved.id,
        updated.revision,
        "remove",
    )
    .unwrap();
    drop(repo);
    let repo = Repository::open(&path).unwrap();
    let audits = repo.correction_records(&vehicle).unwrap().audits;
    assert_eq!(audits.len(), 3);
    assert!(audits[0].new_values.is_null());
    assert_eq!(
        serde_json::from_value::<gear_life_domain::StoredCoolantComparison>(
            audits[0].prior_values.clone()
        )
        .unwrap(),
        updated
    );
}
