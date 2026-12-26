use gear_life_domain::*;
use serde_json::json;

fn input() -> ProjectionInput {
    let component = serde_json::from_value(json!({"vehicleComponentId":"c","vehicleId":"v","componentDefinitionId":"d","templateVersion":1})).unwrap();
    let definition = serde_json::from_value(json!({"componentDefinitionId":"d","templateId":"t","templateVersion":1,"parentId":null,"system":"engine","displayName":"Component","position":null,"meshIds":[],"applicability":"all"})).unwrap();
    let rule = serde_json::from_value(json!({"ruleId":"r","version":1,"componentDefinitionId":"d","strategy":"OFFICIAL_INTERVAL","intervalKm":10000,"intervalMonths":12,"resetActions":["FLUID_CHANGE"],"usageProfile":"NORMAL","sourceId":"s","evidenceClass":"OFFICIAL","reviewStatus":"VERIFIED","conditions":null})).unwrap();
    let baseline = serde_json::from_value(json!({"baselineId":"b","vehicleComponentId":"c","purpose":"SERVICE","date":"2024-01-31","km":10000,"precision":"EXACT","origin":"USER_DECLARATION","createdAt":"2024-01-31T00:00:00Z","revision":1})).unwrap();
    let reading = serde_json::from_value(json!({"readingId":"o","vehicleId":"v","readingDate":"2024-03-31","km":12000,"createdAt":"2024-03-31T00:00:00Z","revision":1})).unwrap();
    ProjectionInput {
        as_of_date: CivilDate::parse("2024-03-31").unwrap(),
        component,
        definition,
        usage_profile: UsageProfile::Normal,
        rule: Some(rule),
        source: Some(serde_json::from_value(json!({"sourceId":"s","title":"Synthetic manual","urlOrDocumentId":"synthetic","sectionOrPage":null,"variant":null,"conditions":null,"retrievedOn":"2024-01-01","evidenceClass":"OFFICIAL","reviewStatus":"VERIFIED","notes":null})).unwrap()),
        latest_reading: Some(reading),
        actions: vec![],
        baselines: vec![baseline],
        user_reference: None,
    }
}

fn action(kind: &str, day: &str, km: u64) -> ProjectionService {
    serde_json::from_value(json!({"action":{"actionId":"a","eventId":"e","vehicleComponentId":"c","type":kind,"findings":"observed","baselinePrecision":"EXACT","ruleId":"old","ruleVersion":1},"serviceDate":day,"km":km})).unwrap()
}

#[test]
fn thresholds_and_partial_coverage() {
    let mut i = input();
    i.rule.as_mut().unwrap().interval_months = None;
    for (km, state) in [
        (17999, ScheduleState::NotDue),
        (18000, ScheduleState::DueSoon),
        (20000, ScheduleState::Due),
        (20001, ScheduleState::Overdue),
    ] {
        i.latest_reading.as_mut().unwrap().km = Kilometres::new(km).unwrap();
        assert_eq!(
            project_maintenance(&i).unwrap().projection.schedule_state,
            state
        );
    }
    i.rule.as_mut().unwrap().interval_months = Some(IntervalMonths::new(12).unwrap());
    i.baselines[0].date = None;
    let result = project_maintenance(&i).unwrap();
    assert!(result.projection.partial_coverage);
    assert_eq!(result.projection.schedule_state, ScheduleState::Overdue);
    i.latest_reading.as_mut().unwrap().km = Kilometres::new(12000).unwrap();
    assert_eq!(
        project_maintenance(&i).unwrap().projection.schedule_state,
        ScheduleState::Unknown
    );
}

#[test]
fn official_and_theoretical_threshold_labels_are_distinct() {
    for (km, state, official, theoretical) in [
        (
            18000,
            ScheduleState::DueSoon,
            "Due soon",
            "Approaching reference",
        ),
        (20000, ScheduleState::Due, "Due", "Reference reached"),
        (
            22000,
            ScheduleState::Overdue,
            "Overdue",
            "Reference exceeded",
        ),
    ] {
        let mut i = input();
        i.rule.as_mut().unwrap().interval_months = None;
        i.latest_reading.as_mut().unwrap().km = Kilometres::new(km).unwrap();
        let result = project_maintenance(&i).unwrap();
        assert_eq!(result.projection.schedule_state, state);
        assert_eq!(result.label, official);

        i.rule = None;
        i.source = None;
        i.baselines[0].purpose = BaselinePurpose::Installation;
        i.user_reference = Some(serde_json::from_value(json!({"referenceId":"u","vehicleComponentId":"c","lifespanKm":10000,"createdAt":"2024-01-31T00:00:00Z","revision":1})).unwrap());
        let result = project_maintenance(&i).unwrap();
        assert_eq!(result.projection.schedule_state, state);
        assert_eq!(result.label, theoretical);
    }
}

#[test]
fn calendar_clamps_and_governs_and_is_deterministic() {
    let mut i = input();
    let first = project_maintenance(&i).unwrap();
    assert_eq!(first.distance_progress, Some(20.0));
    assert_eq!(first.projection.due_date.unwrap().as_str(), "2025-01-31");
    assert_eq!(
        project_maintenance(&i).unwrap(),
        project_maintenance(&i).unwrap()
    );
    i.rule.as_mut().unwrap().interval_months = Some(IntervalMonths::new(1).unwrap());
    let result = project_maintenance(&i).unwrap();
    assert_eq!(result.projection.due_date.unwrap().as_str(), "2024-02-29");
    assert_eq!(result.projection.schedule_state, ScheduleState::Overdue);
    assert!(result.calendar_progress.unwrap() > result.distance_progress.unwrap());
    i.as_of_date = CivilDate::parse("2024-04-01").unwrap();
    assert!(
        project_maintenance(&i).unwrap().calendar_progress.unwrap()
            > result.calendar_progress.unwrap()
    );
}

#[test]
fn resets_and_inspection_preserve_installation() {
    let mut i = input();
    let mut installation = i.baselines[0].clone();
    installation.purpose = BaselinePurpose::Installation;
    i.baselines.push(installation);
    i.actions.push(action("INSPECTION", "2024-02-15", 11000));
    i.actions.push(action("FLUID_CHANGE", "2024-03-01", 11500));
    let result = project_maintenance(&i).unwrap();
    assert_eq!(result.schedule_baseline.unwrap().km.unwrap().get(), 11500);
    assert_eq!(
        result.installation_baseline.unwrap().km.unwrap().get(),
        10000
    );
    assert_eq!(
        result
            .projection
            .latest_inspection
            .unwrap()
            .action
            .findings
            .as_deref(),
        Some("observed")
    );
    i.rule.as_mut().unwrap().strategy = Strategy::Inspection;
    i.rule.as_mut().unwrap().review_status = ReviewStatus::Draft;
    let result = project_maintenance(&i).unwrap();
    assert_eq!(
        result.projection.schedule_state,
        ScheduleState::InspectionRequired
    );
    assert_eq!(result.projection.progress, None);
}

#[test]
fn theoretical_unknown_and_invalid_inputs() {
    let mut i = input();
    i.rule = None;
    i.source = None;
    i.baselines[0].purpose = BaselinePurpose::Installation;
    i.baselines[0].precision = BaselinePrecision::Approximate;
    i.user_reference = Some(serde_json::from_value(json!({"referenceId":"u","vehicleComponentId":"c","lifespanKm":2000,"createdAt":"2024-01-31T00:00:00Z","revision":1})).unwrap());
    let result = project_maintenance(&i).unwrap();
    assert_eq!(result.projection.schedule_state, ScheduleState::Due);
    assert_eq!(result.projection.tracking_state, TrackingState::Estimated);
    assert_eq!(result.evidence_class, EvidenceClass::UserAssumption);
    i.user_reference = None;
    assert_eq!(
        project_maintenance(&i).unwrap().projection.schedule_state,
        ScheduleState::Unknown
    );
    i.baselines.clear();
    assert_eq!(
        project_maintenance(&i).unwrap().projection.tracking_state,
        TrackingState::Unknown
    );
    i = input();
    i.latest_reading.as_mut().unwrap().km = Kilometres::new(9999).unwrap();
    assert!(project_maintenance(&i).is_err());
    i = input();
    i.usage_profile = UsageProfile::Severe;
    assert!(project_maintenance(&i).is_err());
    assert!(IntervalKm::new(0).is_err());
}

#[test]
fn profiles_templates_and_month_ends_are_data_driven() {
    for (start, expected) in [
        ("2023-01-31", "2023-02-28"),
        ("2024-01-31", "2024-02-29"),
        ("2024-04-30", "2024-05-30"),
    ] {
        let mut i = input();
        i.baselines[0].date = Some(CivilDate::parse(start).unwrap());
        i.as_of_date = CivilDate::parse("2024-06-01").unwrap();
        i.latest_reading = None;
        i.rule.as_mut().unwrap().interval_months = Some(IntervalMonths::new(1).unwrap());
        assert_eq!(
            project_maintenance(&i)
                .unwrap()
                .projection
                .due_date
                .unwrap()
                .as_str(),
            expected
        );
    }
    let mut i = input();
    i.definition.template_id = TemplateId("second".into());
    i.definition.component_definition_id = ComponentDefinitionId("other".into());
    i.component.component_definition_id = ComponentDefinitionId("other".into());
    i.rule.as_mut().unwrap().component_definition_id = ComponentDefinitionId("other".into());
    i.rule.as_mut().unwrap().usage_profile = UsageProfile::Severe;
    i.usage_profile = UsageProfile::Severe;
    assert_eq!(
        project_maintenance(&i).unwrap().distance_progress,
        Some(20.0)
    );
}

#[test]
fn sourced_inspection_schedule_has_next_date_without_wear_percentage() {
    let mut i = input();
    let rule = i.rule.as_mut().unwrap();
    rule.strategy = Strategy::Inspection;
    rule.reset_actions = vec![ActionType::Inspection];
    rule.source_id = Some(SourceId("s".into()));
    i.source = Some(serde_json::from_value(json!({"sourceId":"s","title":"Synthetic manual","urlOrDocumentId":"synthetic","sectionOrPage":null,"variant":null,"conditions":null,"retrievedOn":"2024-01-01","evidenceClass":"OFFICIAL","reviewStatus":"VERIFIED","notes":null})).unwrap());
    i.actions.push(action("INSPECTION", "2024-02-15", 11000));
    let result = project_maintenance(&i).unwrap();
    assert_eq!(result.projection.due_date.unwrap().as_str(), "2025-02-15");
    assert_eq!(result.projection.schedule_state, ScheduleState::NotDue);
    assert_eq!(result.label, "Inspection not due");
    assert_eq!(result.projection.progress, None);
    assert_eq!(result.distance_progress, None);
    assert_eq!(result.calendar_progress, None);
    assert_eq!(result.bar_progress, None);
    assert_eq!(
        result
            .projection
            .latest_inspection
            .unwrap()
            .action
            .findings
            .as_deref(),
        Some("observed")
    );
}

#[test]
fn numerical_evidence_requires_reviewed_matching_sources() {
    for strategy in [
        Strategy::OfficialInterval,
        Strategy::TheoreticalLifespan,
        Strategy::Inspection,
    ] {
        for missing in 0..4 {
            let mut i = input();
            let rule = i.rule.as_mut().unwrap();
            rule.strategy = strategy;
            if strategy == Strategy::TheoreticalLifespan {
                rule.interval_months = None;
                rule.evidence_class = EvidenceClass::TechnicalEstimate;
                i.source.as_mut().unwrap().evidence_class = EvidenceClass::TechnicalEstimate;
            }
            match missing {
                0 => i.source = None,
                1 => i.source.as_mut().unwrap().review_status = ReviewStatus::Rejected,
                2 => i.rule.as_mut().unwrap().review_status = ReviewStatus::Rejected,
                _ => {
                    i.rule.as_mut().unwrap().evidence_class = EvidenceClass::Unknown;
                    i.source.as_mut().unwrap().evidence_class = EvidenceClass::Unknown;
                }
            }
            if strategy == Strategy::Inspection {
                let result = project_maintenance(&i).unwrap();
                assert_eq!(
                    result.projection.schedule_state,
                    ScheduleState::InspectionRequired
                );
                assert_eq!(result.projection.due_date, None);
                assert_eq!(result.projection.distance_remaining_km, None);
            } else {
                assert!(project_maintenance(&i).is_err());
            }
        }
    }
    let mut i = input();
    i.rule.as_mut().unwrap().strategy = Strategy::TheoreticalLifespan;
    i.rule.as_mut().unwrap().interval_months = None;
    i.rule.as_mut().unwrap().review_status = ReviewStatus::Rejected;
    i.source = None;
    i.baselines[0].purpose = BaselinePurpose::Installation;
    i.user_reference = Some(serde_json::from_value(json!({"referenceId":"u","vehicleComponentId":"c","lifespanKm":2000,"createdAt":"2024-01-31T00:00:00Z","revision":1})).unwrap());
    assert_eq!(
        project_maintenance(&i).unwrap().projection.schedule_state,
        ScheduleState::Due
    );
}

#[test]
fn replacement_resets_installation_only_when_rule_allows_it() {
    let mut i = input();
    i.baselines[0].purpose = BaselinePurpose::Installation;
    i.actions.push(action("REPLACEMENT", "2024-02-15", 11000));
    i.rule.as_mut().unwrap().strategy = Strategy::TheoreticalLifespan;
    i.rule.as_mut().unwrap().interval_months = None;
    i.user_reference = Some(serde_json::from_value(json!({"referenceId":"u","vehicleComponentId":"c","lifespanKm":2000,"createdAt":"2024-01-31T00:00:00Z","revision":1})).unwrap());
    assert_eq!(
        project_maintenance(&i)
            .unwrap()
            .installation_baseline
            .unwrap()
            .km
            .unwrap()
            .get(),
        10000
    );
    i.rule
        .as_mut()
        .unwrap()
        .reset_actions
        .push(ActionType::Replacement);
    assert_eq!(
        project_maintenance(&i)
            .unwrap()
            .installation_baseline
            .unwrap()
            .km
            .unwrap()
            .get(),
        11000
    );
}

#[test]
fn baselines_use_available_ordering_and_reject_conflicts() {
    let mut i = input();
    let mut newer = i.baselines[0].clone();
    newer.date = None;
    newer.km = Some(Kilometres::new(11000).unwrap());
    i.baselines.push(newer);
    assert_eq!(
        project_maintenance(&i)
            .unwrap()
            .schedule_baseline
            .unwrap()
            .km
            .unwrap()
            .get(),
        11000
    );
    i.baselines.reverse();
    assert_eq!(
        project_maintenance(&i)
            .unwrap()
            .schedule_baseline
            .unwrap()
            .km
            .unwrap()
            .get(),
        11000
    );
    i.baselines[1].date = None;
    assert_eq!(
        project_maintenance(&i)
            .unwrap()
            .schedule_baseline
            .unwrap()
            .km
            .unwrap()
            .get(),
        11000
    );
    i.baselines[1].date = Some(CivilDate::parse("2024-02-01").unwrap());
    i.baselines[1].km = Some(Kilometres::new(11500).unwrap());
    i.baselines[0].date = Some(CivilDate::parse("2024-03-01").unwrap());
    assert!(project_maintenance(&i).is_err());
    i.baselines[0].date = None;
    i.baselines[0].km = None;
    i.baselines[0].date = Some(CivilDate::parse("2024-03-01").unwrap());
    i.baselines[1].date = None;
    assert!(project_maintenance(&i).is_err());
}

#[test]
fn equal_mileage_with_missing_date_is_rejected_in_both_orders() {
    let mut i = input();
    let mut undated = i.baselines[0].clone();
    undated.date = None;
    undated.baseline_id = serde_json::from_value(json!("other")).unwrap();
    i.baselines.push(undated);
    assert!(project_maintenance(&i).is_err());
    i.baselines.reverse();
    assert!(project_maintenance(&i).is_err());
}

#[test]
fn distinct_coolant_full_changes_at_the_same_point_are_ambiguous() {
    let mut i = input();
    i.definition.component_definition_id.0 = "synthetic-uno-coolant".into();
    i.component.component_definition_id = i.definition.component_definition_id.clone();
    i.baselines.clear();
    i.rule = None;
    i.source = None;
    let first = action("FLUID_CHANGE", "2024-02-01", 11000);
    let mut second = first.clone();
    second.action.action_id.0 = "other".into();
    i.actions = vec![first, second];
    for _ in 0..2 {
        let error = project_maintenance(&i).unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidValue);
        assert_eq!(error.field.as_deref(), Some("baseline"));
        assert_eq!(error.message, "Baseline ordering cannot be resolved");
        i.actions.reverse();
    }
    i.actions.reverse();
    i.actions[1].service_date = CivilDate::parse("2024-03-01").unwrap();
    let result = project_maintenance(&i).unwrap();
    let full_change = result
        .projection
        .coolant_history
        .unwrap()
        .full_change
        .unwrap();
    assert_eq!(full_change.date.unwrap().as_str(), "2024-03-01");
}

#[test]
fn declaration_mileage_is_validated_without_distance_schedule() {
    for mode in 0..3 {
        let mut i = input();
        i.baselines[0].purpose = BaselinePurpose::Installation;
        i.baselines[0].km = Some(Kilometres::new(15000).unwrap());
        match mode {
            0 => {
                i.rule = None;
                i.source = None;
            }
            1 => i.rule.as_mut().unwrap().interval_km = None,
            _ => {
                i.rule.as_mut().unwrap().strategy = Strategy::Inspection;
                i.rule.as_mut().unwrap().review_status = ReviewStatus::Draft;
            }
        }
        assert!(project_maintenance(&i).is_err());
        i.latest_reading = None;
        i.actions.push(action("INSPECTION", "2024-03-01", 12000));
        assert!(project_maintenance(&i).is_err());
    }
}

fn coolant_input() -> CoolantProjectionInput {
    let mut history = input();
    history.definition.component_definition_id.0 = "synthetic-uno-coolant".into();
    history.component.component_definition_id = history.definition.component_definition_id.clone();
    history.baselines[0].purpose = BaselinePurpose::CoolantFullChange;
    history.rule = None;
    history.source = None;
    CoolantProjectionInput {
        history,
        template_id: TemplateId("t".into()),
        template_version: Version::new(1).unwrap(),
        variant: "synthetic".into(),
        conditions: None,
        official_rule: None,
        comparisons: vec![CoolantReference {
            name: "Planning".into(),
            vehicle_component_id: VehicleComponentId("c".into()),
            interval_km: Some(IntervalKm::new(10000).unwrap()),
            interval_months: Some(IntervalMonths::new(1).unwrap()),
        }],
    }
}

fn fluid(operation: &str) -> FluidDetails {
    serde_json::from_value(json!({"operation":operation,"contents":"COOLANT_WATER_MIXTURE","product":"Example","productForm":"CONCENTRATE","concentrationPercent":40.0,"concentrationBasis":"RESULTING_FILL","waterType":"DEMINERALIZED","waterDetails":null,"amount":null,"amountUnit":null,"observations":null,"evidenceReference":null,"source":null,"confidence":null})).unwrap()
}

fn eligible_coolant_input() -> CoolantProjectionInput {
    let mut i = coolant_input();
    let mut service = action("FLUID_CHANGE", "2024-01-31", 10000);
    service.action.fluid_details = Some(fluid("FULL_CHANGE"));
    i.history.baselines.clear();
    i.history.actions.push(service);
    let mut rule = input().rule.unwrap();
    rule.component_definition_id = i.history.definition.component_definition_id.clone();
    let mut source = input().source.unwrap();
    source.variant = Some("synthetic".into());
    i.official_rule = Some(CoolantRule {
        rule,
        source,
        template_id: i.template_id.clone(),
        template_version: i.template_version,
        variant: i.variant.clone(),
        conditions: None,
        fill: fluid("FULL_CHANGE"),
        compatible_additions: vec![fluid("TOP_UP")],
    });
    i
}

#[test]
fn coolant_comparisons_preserve_partial_history_and_signed_limits() {
    let mut i = coolant_input();
    i.comparisons.push(CoolantReference {
        name: "Distance".into(),
        interval_months: None,
        ..i.comparisons[0].clone()
    });
    let result = project_coolant(&i).unwrap();
    assert_eq!(result.history.elapsed_km, Some(2000));
    assert_eq!(result.comparisons[1].interval.distance_percent, Some(20.0));
    assert_eq!(
        result.comparisons[1].interval.remaining_km.unwrap().get(),
        8000
    );
    assert_eq!(
        result.comparisons[1].evidence_class,
        EvidenceClass::UserAssumption
    );
    assert_eq!(
        result.comparisons[0]
            .interval
            .target_date
            .as_ref()
            .unwrap()
            .as_str(),
        "2024-02-29"
    );
    assert_eq!(result.comparisons[0].interval.remaining_days, Some(-31));
    assert_eq!(result.comparisons[0].interval.state, ScheduleState::Overdue);
    assert!(result.official.is_none());
    i.history.baselines[0].km = None;
    let result = project_coolant(&i).unwrap();
    assert!(result.comparisons[0].interval.partial_coverage);
    assert_eq!(result.comparisons[0].interval.state, ScheduleState::Overdue);
    assert!(result.comparisons[0].interval.remaining_km.is_none());
    i.history.baselines[0].km = Some(Kilometres::new(10000).unwrap());
    i.history.baselines[0].date = None;
    let result = project_coolant(&i).unwrap();
    assert!(result.comparisons[0].interval.partial_coverage);
    assert_eq!(result.comparisons[0].interval.state, ScheduleState::Unknown);
    assert_eq!(result.history.elapsed_days, None);
    i.history.baselines.clear();
    let result = project_coolant(&i).unwrap();
    assert!(result.history.elapsed_km.is_none());
    assert!(result.comparisons[0].interval.target_km.is_none());
    assert!(result.comparisons[0].interval.remaining_days.is_none());
}

#[test]
fn coolant_reviewed_rules_require_matching_evidence_and_fill() {
    let i = eligible_coolant_input();
    let result = project_coolant(&i).unwrap();
    assert_eq!(result.official.unwrap().remaining_km.unwrap().get(), 8000);
    for mutation in 0..9 {
        let mut case = i.clone();
        let candidate = case.official_rule.as_mut().unwrap();
        match mutation {
            0 => candidate.template_id.0 = "other".into(),
            1 => candidate.template_version = Version::new(2).unwrap(),
            2 => candidate.rule.component_definition_id.0 = "other".into(),
            3 => candidate.rule.usage_profile = UsageProfile::Severe,
            4 => candidate.source.review_status = ReviewStatus::Draft,
            5 => candidate.rule.review_status = ReviewStatus::Draft,
            6 => candidate.fill.product = Some("other".into()),
            7 => candidate.rule.reset_actions.clear(),
            _ => candidate.conditions = Some("different".into()),
        }
        assert!(
            project_coolant(&case).unwrap().official.is_none(),
            "case {mutation}"
        );
    }
    let mut case = i.clone();
    let mut addition = action("FLUID_TOP_UP", "2024-02-01", 10500);
    addition.action.fluid_details = Some(fluid("TOP_UP"));
    case.history.actions.push(addition);
    assert!(project_coolant(&case).unwrap().official.is_some());
    case.history.actions[1].action.fluid_details = None;
    let result = project_coolant(&case).unwrap();
    assert!(result.official.is_none());
    assert_eq!(result.history.elapsed_km, Some(2000));
    assert_eq!(
        result.comparisons[0].interval.remaining_km.unwrap().get(),
        8000
    );
}

#[test]
fn coolant_rejects_invalid_inputs_and_marks_stale_readings() {
    let mut i = coolant_input();
    i.history.as_of_date = CivilDate::parse("2024-04-01").unwrap();
    i.history.baselines[0].precision = BaselinePrecision::Approximate;
    let result = project_coolant(&i).unwrap();
    assert!(result.mileage_is_stale);
    assert_eq!(result.reading_date.unwrap().as_str(), "2024-03-31");
    assert_eq!(
        result.history.full_change.unwrap().precision,
        BaselinePrecision::Approximate
    );
    i.comparisons[0].vehicle_component_id.0 = "other".into();
    assert!(project_coolant(&i).is_err());
    i.comparisons[0].vehicle_component_id.0 = "c".into();
    i.history.baselines[0].date = Some(CivilDate::parse("2025-01-01").unwrap());
    assert!(project_coolant(&i).is_err());
}

#[test]
fn coolant_history_rejects_conflicts_and_does_not_use_earlier_readings() {
    let mut i = coolant_input();
    i.history.latest_reading.as_mut().unwrap().reading_date =
        CivilDate::parse("2024-01-01").unwrap();
    i.history.latest_reading.as_mut().unwrap().km = Kilometres::new(9000).unwrap();
    let result = project_coolant(&i).unwrap();
    assert_eq!(result.history.elapsed_km, None);
    assert_eq!(result.comparisons[0].interval.remaining_km, None);
    let mut conflicting = i.history.baselines[0].clone();
    conflicting.baseline_id.0 = "other".into();
    conflicting.date = Some(CivilDate::parse("2024-02-01").unwrap());
    conflicting.km = Some(Kilometres::new(9500).unwrap());
    i.history.baselines.push(conflicting);
    assert!(project_coolant(&i).is_err());
}

#[test]
fn coolant_eligibility_ignores_record_metadata_and_reports_additions() {
    let mut input = eligible_coolant_input();
    let fill = input.history.actions[0]
        .action
        .fluid_details
        .as_mut()
        .unwrap();
    fill.observations = Some("observed".into());
    fill.evidence_reference = Some("document".into());
    let mut addition = action("FLUID_TOP_UP", "2024-02-01", 10500);
    let mut details = fluid("TOP_UP");
    details.source = Some("receipt".into());
    details.confidence = Some("high".into());
    addition.action.fluid_details = Some(details);
    input.history.actions.push(addition);
    let result = project_coolant(&input).unwrap();
    assert_eq!(result.eligibility, CoolantEligibility::Applicable);
    assert!(result.fill.is_some());
    assert_eq!(result.additions.len(), 1);
    input.history.actions[1]
        .action
        .fluid_details
        .as_mut()
        .unwrap()
        .product = Some("other".into());
    let result = project_coolant(&input).unwrap();
    assert_eq!(result.eligibility, CoolantEligibility::IncompatibleAddition);
    assert!(result.official.is_none());
    assert_eq!(result.history.elapsed_km, Some(2000));
}

#[test]
fn coolant_unrepresentable_target_does_not_hide_other_comparisons() {
    let mut input = coolant_input();
    let mut invalid = input.comparisons[0].clone();
    invalid.interval_months = Some(IntervalMonths::new(100000).unwrap());
    input.comparisons.push(invalid);
    let result = project_coolant(&input).unwrap();
    assert!(!result.comparisons[0].unrepresentable);
    assert!(result.comparisons[1].unrepresentable);
    assert_eq!(
        result.comparisons[1].interval.remaining_km.unwrap().get(),
        8000
    );
    assert!(result.comparisons[1].interval.target_date.is_none());
}

#[test]
fn coolant_top_up_without_full_change_remains_visible() {
    let mut input = coolant_input();
    input.history.baselines.clear();
    input
        .history
        .actions
        .push(action("FLUID_TOP_UP", "2024-02-01", 10500));
    let result = project_coolant(&input).unwrap();
    assert_eq!(result.additions.len(), 1);
    assert!(result.history.full_change.is_none());
    assert!(result.history.elapsed_days.is_none());
    assert!(result.history.elapsed_km.is_none());
    assert!(result.comparisons[0].interval.target_km.is_none());
    assert!(result.comparisons[0].interval.target_date.is_none());
    assert!(result.comparisons[0].interval.remaining_km.is_none());
    assert!(result.comparisons[0].interval.remaining_days.is_none());
}

#[test]
fn coolant_official_unrepresentable_dimensions_preserve_independent_limits() {
    for (reading, state) in [
        (11999, ScheduleState::Unknown),
        (12000, ScheduleState::Due),
        (12001, ScheduleState::Overdue),
    ] {
        let mut input = eligible_coolant_input();
        let rule = &mut input.official_rule.as_mut().unwrap().rule;
        rule.interval_km = Some(IntervalKm::new(2000).unwrap());
        rule.interval_months = Some(IntervalMonths::new(100000).unwrap());
        input.history.latest_reading.as_mut().unwrap().km = Kilometres::new(reading).unwrap();
        let result = project_coolant(&input).unwrap();
        assert_eq!(result.eligibility, CoolantEligibility::Unrepresentable);
        let interval = result.official.unwrap();
        assert_eq!(interval.target_km.unwrap().get(), 12000);
        assert_eq!(interval.remaining_km.unwrap().get(), 12000 - reading as i64);
        assert!(interval.target_date.is_none());
        assert!(interval.remaining_days.is_none());
        assert!(interval.partial_coverage);
        assert_eq!(interval.state, state);
    }
    let mut input = eligible_coolant_input();
    let rule = &mut input.official_rule.as_mut().unwrap().rule;
    rule.interval_km = Some(IntervalKm::new(9_007_199_254_740_991).unwrap());
    rule.interval_months = Some(IntervalMonths::new(1).unwrap());
    let result = project_coolant(&input).unwrap();
    assert_eq!(result.eligibility, CoolantEligibility::Unrepresentable);
    let interval = result.official.unwrap();
    assert!(interval.target_km.is_none());
    assert!(interval.remaining_km.is_none());
    assert_eq!(interval.target_date.unwrap().as_str(), "2024-02-29");
    assert_eq!(interval.remaining_days, Some(-31));
    assert!(interval.partial_coverage);
    assert_eq!(interval.state, ScheduleState::Overdue);
}

#[test]
fn coolant_comparison_audit_values_round_trip() {
    let value = StoredCoolantComparison {
        id: "comparison".into(),
        reference: coolant_input().comparisons[0].clone(),
        revision: 2,
    };
    let encoded = serde_json::to_value(&value).unwrap();
    assert_eq!(
        serde_json::from_value::<StoredCoolantComparison>(encoded).unwrap(),
        value
    );
    let kind = serde_json::to_string(&EntityType::CoolantComparison).unwrap();
    assert_eq!(kind, "\"COOLANT_COMPARISON\"");
    assert_eq!(
        serde_json::from_str::<EntityType>(&kind).unwrap(),
        EntityType::CoolantComparison
    );
}
