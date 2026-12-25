use gear_life_domain::*;
use serde_json::{json, Value};

#[test]
fn maintenance_fixture_round_trips() {
    let fixture: Value =
        serde_json::from_str(include_str!("fixtures/record_maintenance.json")).unwrap();
    let request: RecordMaintenanceRequest = serde_json::from_value(fixture.clone()).unwrap();
    assert_eq!(request.vehicle_id.0, "vehicle:opaque-01");
    assert_eq!(request.kilometres.get(), 0);
    assert_eq!(request.cost_cents, None);
    assert_eq!(request.actions[0].r#type, ActionType::Inspection);
    assert_eq!(serde_json::to_value(request).unwrap(), fixture);
}

#[test]
fn rejects_invalid_numbers_and_dates() {
    for value in [json!(-1), json!(1.5), json!(9007199254740992_u64)] {
        assert!(serde_json::from_value::<Kilometres>(value).is_err());
    }
    assert!(serde_json::from_value::<BrlCents>(json!(-1)).is_err());
    assert!(serde_json::from_value::<BrlCents>(json!(9007199254740992_u64)).is_err());
    assert!(serde_json::from_value::<IntervalKm>(json!(0)).is_err());
    assert!(serde_json::from_value::<IntervalMonths>(json!(0)).is_err());
    for date in ["2023-02-29", "2024-13-01", "2024-1-01", "2024-04-31"] {
        assert!(CivilDate::parse(date).is_err());
    }
    assert_eq!(
        CivilDate::parse("2024-02-29").unwrap().as_str(),
        "2024-02-29"
    );
}

#[test]
fn zero_is_distinct_from_missing() {
    let mut fixture: Value =
        serde_json::from_str(include_str!("fixtures/record_maintenance.json")).unwrap();
    let missing: RecordMaintenanceRequest = serde_json::from_value(fixture.clone()).unwrap();
    fixture["costCents"] = json!(0);
    let zero: RecordMaintenanceRequest = serde_json::from_value(fixture).unwrap();
    assert_eq!(missing.cost_cents, None);
    assert_eq!(zero.cost_cents.unwrap().get(), 0);
    let unknown: Option<Kilometres> = serde_json::from_value(Value::Null).unwrap();
    let zero: Option<Kilometres> = serde_json::from_value(json!(0)).unwrap();
    assert_ne!(unknown, zero);
    assert_eq!(serde_json::to_value(zero).unwrap(), json!(0));
}

#[test]
fn enum_strings_are_stable() {
    for (action, expected) in [
        (ActionType::Replacement, "REPLACEMENT"),
        (ActionType::FluidChange, "FLUID_CHANGE"),
        (ActionType::Inspection, "INSPECTION"),
        (ActionType::Repair, "REPAIR"),
        (ActionType::Lubrication, "LUBRICATION"),
    ] {
        assert_eq!(serde_json::to_value(action).unwrap(), json!(expected));
        assert_eq!(
            serde_json::from_value::<ActionType>(json!(expected)).unwrap(),
            action
        );
    }
    assert_eq!(
        serde_json::to_value(TrackingState::Estimated).unwrap(),
        json!("ESTIMATED")
    );
    assert_eq!(
        serde_json::to_value(ScheduleState::InspectionRequired).unwrap(),
        json!("INSPECTION_REQUIRED")
    );
    assert_eq!(
        serde_json::to_value(Strategy::OfficialInterval).unwrap(),
        json!("OFFICIAL_INTERVAL")
    );
}

#[test]
fn validators_use_explicit_date_and_structured_errors() {
    let mut request: RecordMaintenanceRequest =
        serde_json::from_str(include_str!("fixtures/record_maintenance.json")).unwrap();
    let today = CivilDate::parse("2024-02-28").unwrap();
    let err = request.validate(&today).unwrap_err();
    assert_eq!(err.code, ErrorCode::FutureDate);
    assert_eq!(err.field.as_deref(), Some("serviceDate"));
    assert_eq!(
        serde_json::to_value(err).unwrap()["code"],
        json!("FUTURE_DATE")
    );
    request.actions.clear();
    let err = request
        .validate(&CivilDate::parse("2024-02-29").unwrap())
        .unwrap_err();
    assert_eq!(err.field.as_deref(), Some("actions"));
}
