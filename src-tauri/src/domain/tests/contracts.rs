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

#[test]
fn evidence_and_review_strings_are_stable() {
    for (value, expected) in [
        (EvidenceClass::Official, "OFFICIAL"),
        (EvidenceClass::TechnicalEstimate, "TECHNICAL_ESTIMATE"),
        (EvidenceClass::UserAssumption, "USER_ASSUMPTION"),
        (EvidenceClass::Unknown, "UNKNOWN"),
    ] {
        assert_eq!(serde_json::to_value(value).unwrap(), json!(expected));
        assert_eq!(
            serde_json::from_value::<EvidenceClass>(json!(expected)).unwrap(),
            value
        );
    }
    for (value, expected) in [
        (ReviewStatus::Draft, "DRAFT"),
        (ReviewStatus::Verified, "VERIFIED"),
        (ReviewStatus::Rejected, "REJECTED"),
    ] {
        assert_eq!(serde_json::to_value(value).unwrap(), json!(expected));
        assert_eq!(
            serde_json::from_value::<ReviewStatus>(json!(expected)).unwrap(),
            value
        );
    }
    assert!(serde_json::from_value::<ReviewStatus>(json!("UNKNOWN")).is_err());
    assert!(serde_json::from_value::<EvidenceClass>(json!("SECONDARY")).is_err());
}

#[test]
fn remaining_distance_is_signed_and_safe() {
    for value in [-(MAX_SAFE_INTEGER as i64), -1, 0, MAX_SAFE_INTEGER as i64] {
        let distance: SignedKilometres = serde_json::from_value(json!(value)).unwrap();
        assert_eq!(distance.get(), value);
        assert_eq!(serde_json::to_value(distance).unwrap(), json!(value));
    }
    for value in [-(MAX_SAFE_INTEGER as i64) - 1, MAX_SAFE_INTEGER as i64 + 1] {
        assert!(SignedKilometres::new(value).is_err());
        assert!(serde_json::from_value::<SignedKilometres>(json!(value)).is_err());
    }
}

#[test]
fn corrections_validate_replacement_values() {
    let today = CivilDate::parse("2024-02-29").unwrap();
    let request = |entity: &str, replacement: Value| {
        json!({
            "entityType": entity, "entityId": "id", "expectedRevision": 0,
            "replacementValues": replacement, "reason": "Correction"
        })
    };
    for (entity, replacement) in [
        ("VEHICLE", json!({"nickname":"Car", "usageProfile":null})),
        (
            "ODOMETER_READING",
            json!({"readingDate":"2024-02-29", "km":0}),
        ),
        (
            "MAINTENANCE_EVENT",
            json!({"serviceDate":"2024-02-29", "km":0, "costCents":0}),
        ),
        (
            "MAINTENANCE_ACTION",
            json!({"vehicleComponentId":"component", "type":"INSPECTION", "baselinePrecision":"EXACT"}),
        ),
        (
            "BASELINE_DECLARATION",
            json!({"purpose":"INSTALLATION", "date":null, "km":0, "precision":"EXACT", "origin":"USER_DECLARATION"}),
        ),
        ("USER_REFERENCE", json!({"lifespanKm":1})),
    ] {
        let value = request(entity, replacement);
        let parsed: CorrectRecordRequest = serde_json::from_value(value).unwrap();
        parsed.validate(&today).unwrap();
        let round_trip: CorrectRecordRequest =
            serde_json::from_value(serde_json::to_value(&parsed).unwrap()).unwrap();
        assert_eq!(round_trip, parsed);
    }
    for replacement in [
        json!({"serviceDate":"2024-02-30", "km":0}),
        json!({"serviceDate":"2024-02-29", "km":1.5}),
        json!({"serviceDate":"2024-02-29", "km":0, "costCents":-1}),
        json!({"serviceDate":"2024-02-29", "km":9007199254740992_u64}),
        json!({"serviceDate":"2024-02-29", "km":0, "extra":true}),
    ] {
        assert!(serde_json::from_value::<CorrectRecordRequest>(request(
            "MAINTENANCE_EVENT",
            replacement
        ))
        .is_err());
    }
    let future: CorrectRecordRequest = serde_json::from_value(request(
        "ODOMETER_READING",
        json!({"readingDate":"2024-03-01", "km":0}),
    ))
    .unwrap();
    assert_eq!(
        future.validate(&today).unwrap_err().code,
        ErrorCode::FutureDate
    );
    let mismatch: CorrectRecordRequest = serde_json::from_value(request(
        "VEHICLE",
        json!({"readingDate":"2024-02-29", "km":0}),
    ))
    .unwrap();
    assert_eq!(
        mismatch.validate(&today).unwrap_err().field.as_deref(),
        Some("replacementValues")
    );
    let empty_baseline: CorrectRecordRequest = serde_json::from_value(request(
        "BASELINE_DECLARATION",
        json!({"purpose":"INSTALLATION", "precision":"EXACT", "origin":"USER_DECLARATION"}),
    ))
    .unwrap();
    assert!(empty_baseline.validate(&today).is_err());
    assert!(serde_json::from_value::<CorrectRecordRequest>(request(
        "USER_REFERENCE",
        json!({"lifespanKm":0})
    ))
    .is_err());
}

#[test]
fn projection_service_keeps_event_date_and_kilometres() {
    let value = json!({"action": {"actionId":"a", "eventId":"e", "vehicleComponentId":"c", "type":"INSPECTION", "findings":"ok", "baselinePrecision":"EXACT", "ruleId":null, "ruleVersion":null}, "serviceDate":"2024-02-29", "km":0});
    let service: ProjectionService = serde_json::from_value(value.clone()).unwrap();
    assert_eq!(service.service_date.as_str(), "2024-02-29");
    assert_eq!(service.km.get(), 0);
    assert_eq!(serde_json::to_value(service).unwrap(), value);
}

#[test]
fn maintenance_action_measurement_roundtrips_without_changing_legacy_shape() {
    let legacy = json!({"actionId":"a", "eventId":"e", "vehicleComponentId":"c", "type":"INSPECTION", "findings":"ok", "baselinePrecision":"EXACT", "ruleId":null, "ruleVersion":null});
    let action: MaintenanceAction = serde_json::from_value(legacy.clone()).unwrap();
    assert_eq!(serde_json::to_value(action).unwrap(), legacy);
    let mut measured = legacy;
    measured["measurement"] = json!({"testName":"test", "method":"method", "value":1.5, "unit":"u", "conditions":null, "evidenceReference":null, "confidence":"UNKNOWN", "group":null, "fillPeriod":null, "additions":null});
    let action: MaintenanceAction = serde_json::from_value(measured.clone()).unwrap();
    assert_eq!(serde_json::to_value(action).unwrap(), measured);
}

#[test]
fn action_replacement_measurement_preserves_missing_null_and_value() {
    let legacy = json!({"vehicleComponentId":"c", "type":"INSPECTION", "findings":"ok", "baselinePrecision":"EXACT", "ruleId":null, "ruleVersion":null});
    let mut explicit_null = legacy.clone();
    explicit_null["measurement"] = Value::Null;
    let mut measured = legacy.clone();
    measured["measurement"] = json!({"testName":"test", "method":"method", "value":1.5, "unit":"u", "conditions":null, "evidenceReference":null, "confidence":"UNKNOWN", "group":null, "fillPeriod":null, "additions":null});
    for value in [legacy, explicit_null, measured] {
        let replacement: ReplacementValues = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(serde_json::to_value(replacement).unwrap(), value);
    }
}

#[test]
fn measurements_require_finite_values_and_inspection_context() {
    let base = json!({"vehicleId":"v","serviceDate":"2024-01-01","kilometres":10,"actions":[{"vehicleComponentId":"c","type":"INSPECTION","measurement":{"testName":"test","method":"method","value":1.5,"unit":"unit","confidence":"UNKNOWN"}}]});
    let today = CivilDate::parse("2024-01-02").unwrap();
    let valid: RecordMaintenanceRequest = serde_json::from_value(base.clone()).unwrap();
    assert!(valid.validate(&today).is_ok());
    let mut invalid = base.clone();
    invalid["actions"][0]["measurement"]["method"] = json!(" ");
    assert!(serde_json::from_value::<RecordMaintenanceRequest>(invalid)
        .unwrap()
        .validate(&today)
        .is_err());
    let mut invalid = base;
    invalid["actions"][0]["type"] = json!("REPAIR");
    assert!(serde_json::from_value::<RecordMaintenanceRequest>(invalid)
        .unwrap()
        .validate(&today)
        .is_err());
    let mut nonfinite = valid;
    nonfinite.actions[0].measurement.as_mut().unwrap().value = f64::NAN;
    assert!(nonfinite.validate(&today).is_err());
}
