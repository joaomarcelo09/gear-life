use gear_life_domain::{CivilDate, RecordTireRotationRequest, TireAssignmentState};
use serde_json::{json, Value};

fn request() -> Value {
    json!({
        "vehicleId": "vehicle", "expectedRevision": 0, "rotationDate": "2024-02-01", "km": 100,
        "notes": null,
        "before": [
            {"position":"FL", "vehicleComponentId":"a"}, {"position":"FR", "vehicleComponentId":"b"},
            {"position":"RL", "vehicleComponentId":"c"}, {"position":"RR", "vehicleComponentId":"d"}
        ],
        "after": [
            {"position":"FL", "vehicleComponentId":"b"}, {"position":"FR", "vehicleComponentId":"a"},
            {"position":"RL", "vehicleComponentId":"c"}, {"position":"RR", "vehicleComponentId":"d"}
        ]
    })
}

fn valid(value: Value) -> bool {
    let value: RecordTireRotationRequest = serde_json::from_value(value).unwrap();
    value
        .validate(&CivilDate::parse("2024-03-01").unwrap())
        .is_ok()
}

#[test]
fn validates_rotation_permutations_and_dates() {
    let original = request();
    assert!(valid(original.clone()));
    let mut full = original.clone();
    full["after"][2]["vehicleComponentId"] = json!("d");
    full["after"][3]["vehicleComponentId"] = json!("c");
    assert!(valid(full));
    for (field, value) in [
        ("vehicleId", json!(" ")),
        ("rotationDate", json!("2024-04-01")),
    ] {
        let mut changed = original.clone();
        changed[field] = value;
        assert!(!valid(changed));
    }
    let mut unchanged = original.clone();
    unchanged["after"] = unchanged["before"].clone();
    unchanged["after"].as_array_mut().unwrap().reverse();
    assert!(!valid(unchanged));
    let mut duplicate = original.clone();
    duplicate["after"][0]["vehicleComponentId"] = json!("a");
    assert!(!valid(duplicate));
    let mut foreign = original.clone();
    foreign["after"][0]["vehicleComponentId"] = json!("other");
    assert!(!valid(foreign));
    let mut incomplete = original.clone();
    incomplete["after"].as_array_mut().unwrap().pop();
    assert!(!valid(incomplete));
    let mut position = original.clone();
    position["after"][0]["position"] = json!("FR");
    assert!(!valid(position));
    let mut blank = original.clone();
    blank["before"][0]["vehicleComponentId"] = json!(" ");
    assert!(!valid(blank));
    assert!(serde_json::from_value::<RecordTireRotationRequest>(json!({"km": -1})).is_err());
}

#[test]
fn assignment_state_round_trips_and_validates() {
    let value = json!({"vehicleId":"vehicle", "revision":0, "assignments":request()["before"]});
    let state: TireAssignmentState = serde_json::from_value(value.clone()).unwrap();
    assert!(state.validate().is_ok());
    assert_eq!(serde_json::to_value(state).unwrap(), value);
}
