use gear_life_domain::{
    CreateVehicleRequest, ListComponentsRequest, ListMaintenanceHistoryRequest,
    RecordMaintenanceRequest, RecordOdometerRequest,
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
    let event = json!({"vehicleId":vehicle,"serviceDate":"2024-03-01","kilometres":120,"costCents":500,"evidenceReference":"receipt","actions":[{"vehicleComponentId":first,"type":"REPLACEMENT","baselinePrecision":"EXACT","ruleId":"normal","ruleVersion":1,"findings":"worn"},{"vehicleComponentId":second,"type":"INSPECTION","baselinePrecision":"APPROXIMATE"}]});
    let recorded = repository
        .record_maintenance(&request::<RecordMaintenanceRequest>(event.clone()))
        .unwrap();
    assert_eq!(recorded.actions.len(), 2);
    assert_eq!(recorded.actions[0].rule_version.unwrap().get(), 1);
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
    invalid_rule["actions"][0]["ruleVersion"] = json!(2);
    assert!(repository
        .record_maintenance(&request(invalid_rule))
        .is_err());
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
            "DROP TABLE maintenance_actions; DROP TABLE maintenance_events; PRAGMA user_version=4;",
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
