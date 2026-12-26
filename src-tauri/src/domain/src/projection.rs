use chrono::{Months, NaiveDate};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;

use crate::*;

#[derive(Clone, Debug, PartialEq)]
pub struct ProjectionInput {
    pub as_of_date: CivilDate,
    pub component: VehicleComponent,
    pub definition: ComponentDefinition,
    pub usage_profile: UsageProfile,
    pub rule: Option<ReferenceRule>,
    pub source: Option<Source>,
    pub latest_reading: Option<OdometerReading>,
    pub actions: Vec<ProjectionService>,
    pub baselines: Vec<BaselineDeclaration>,
    pub user_reference: Option<UserReference>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EffectiveBaseline {
    pub date: Option<CivilDate>,
    pub km: Option<Kilometres>,
    pub precision: BaselinePrecision,
    pub declaration: Option<BaselineDeclaration>,
    pub action: Option<ProjectionService>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoolantHistory {
    pub full_change: Option<EffectiveBaseline>,
    pub elapsed_days: Option<i64>,
    pub elapsed_km: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaintenanceProjection {
    pub projection: Projection,
    pub schedule_baseline: Option<EffectiveBaseline>,
    pub installation_baseline: Option<EffectiveBaseline>,
    pub distance_progress: Option<f64>,
    pub calendar_progress: Option<f64>,
    pub bar_progress: Option<f64>,
    pub label: String,
    pub color: String,
    pub mileage_is_stale: bool,
    pub evidence_class: EvidenceClass,
}

fn invalid(field: &str, message: &str) -> DomainError {
    error(ErrorCode::InvalidValue, field, message)
}

fn date(value: &CivilDate) -> NaiveDate {
    NaiveDate::parse_from_str(value.as_str(), "%Y-%m-%d").expect("validated civil date")
}

fn action_baseline(action: &ProjectionService) -> EffectiveBaseline {
    EffectiveBaseline {
        date: Some(action.service_date.clone()),
        km: Some(action.km),
        precision: action.action.baseline_precision,
        declaration: None,
        action: Some(action.clone()),
    }
}

fn declaration_baseline(baseline: &BaselineDeclaration) -> EffectiveBaseline {
    EffectiveBaseline {
        date: baseline.date.clone(),
        km: baseline.km,
        precision: baseline.precision,
        declaration: Some(baseline.clone()),
        action: None,
    }
}

fn compare_baselines(a: &EffectiveBaseline, b: &EffectiveBaseline) -> DomainResult<Ordering> {
    let dates = a.date.as_ref().zip(b.date.as_ref()).map(|(a, b)| a.cmp(b));
    let mileage = a.km.zip(b.km).map(|(a, b)| a.cmp(&b));
    match (dates, mileage) {
        (Some(Ordering::Less), Some(Ordering::Greater))
        | (Some(Ordering::Greater), Some(Ordering::Less)) => Err(invalid(
            "baseline",
            "Baseline date and mileage contradict each other",
        )),
        (Some(Ordering::Equal), Some(Ordering::Equal)) if a == b => Ok(Ordering::Equal),
        (Some(Ordering::Equal), Some(Ordering::Equal)) => {
            if let (Some(a), Some(b)) = (&a.declaration, &b.declaration) {
                let mut same = a.clone();
                same.purpose = b.purpose;
                if same == *b && a.purpose != b.purpose {
                    return Ok(if a.purpose == BaselinePurpose::Service {
                        Ordering::Greater
                    } else {
                        Ordering::Less
                    });
                }
            }
            Err(invalid("baseline", "Baseline ordering cannot be resolved"))
        }
        (Some(Ordering::Equal), None) | (None, Some(Ordering::Equal)) if a != b => {
            Err(invalid("baseline", "Baseline ordering cannot be resolved"))
        }
        (Some(Ordering::Equal), Some(order)) | (Some(order), Some(Ordering::Equal)) => Ok(order),
        (Some(order), _) | (_, Some(order)) => Ok(order),
        _ => Err(invalid("baseline", "Baseline ordering cannot be resolved")),
    }
}

fn choose_baseline(
    input: &ProjectionInput,
    purpose: BaselinePurpose,
    resets: &[ActionType],
) -> DomainResult<Option<EffectiveBaseline>> {
    let candidates: Vec<_> = input
        .baselines
        .iter()
        .filter(|b| {
            b.purpose == purpose
                || (purpose == BaselinePurpose::Service
                    && b.purpose == BaselinePurpose::Installation)
        })
        .map(declaration_baseline)
        .chain(
            input
                .actions
                .iter()
                .filter(|a| resets.contains(&a.action.r#type))
                .map(action_baseline),
        )
        .collect();
    let mut selected: Option<EffectiveBaseline> = None;
    for (index, candidate) in candidates.iter().enumerate() {
        for other in &candidates[..index] {
            compare_baselines(candidate, other)?;
        }
        if let Some(current) = &selected {
            if compare_baselines(candidate, current)? == Ordering::Greater {
                selected = Some(candidate.clone());
            }
        } else {
            selected = Some(candidate.clone());
        }
    }
    Ok(selected)
}

fn supported_evidence(input: &ProjectionInput, rule: &ReferenceRule) -> bool {
    let class_matches = matches!(
        (rule.strategy, rule.evidence_class),
        (Strategy::OfficialInterval, EvidenceClass::Official)
            | (
                Strategy::TheoreticalLifespan,
                EvidenceClass::TechnicalEstimate
            )
            | (Strategy::Inspection, EvidenceClass::Official)
    );
    class_matches
        && rule.review_status == ReviewStatus::Verified
        && input.source.as_ref().is_some_and(|source| {
            rule.source_id.as_ref() == Some(&source.source_id)
                && source.evidence_class == rule.evidence_class
                && source.review_status == ReviewStatus::Verified
        })
}

fn validate(input: &ProjectionInput) -> DomainResult<()> {
    if input.component.component_definition_id != input.definition.component_definition_id
        || input.component.template_version != input.definition.template_version
    {
        return Err(invalid(
            "component",
            "Component and definition do not match",
        ));
    }
    if let Some(rule) = &input.rule {
        if rule.component_definition_id != input.definition.component_definition_id
            || rule.usage_profile != input.usage_profile
        {
            return Err(invalid(
                "rule",
                "Rule does not apply to the component and usage profile",
            ));
        }
        if matches!(rule.strategy, Strategy::OfficialInterval)
            && rule.interval_km.is_none()
            && rule.interval_months.is_none()
        {
            return Err(invalid(
                "rule",
                "Official interval requires a distance or calendar interval",
            ));
        }
        if rule.strategy == Strategy::TheoreticalLifespan && rule.interval_months.is_some() {
            return Err(invalid("rule", "Theoretical lifespan must be a distance"));
        }
        if let Some(source) = &input.source {
            if rule.source_id.as_ref() != Some(&source.source_id)
                || rule.evidence_class != source.evidence_class
            {
                return Err(invalid("source", "Source does not match rule"));
            }
        }
    } else if input.source.is_some() {
        return Err(invalid("source", "Source requires a rule"));
    }
    if let Some(reference) = &input.user_reference {
        if reference.vehicle_component_id != input.component.vehicle_component_id {
            return Err(invalid(
                "userReference",
                "Reference belongs to another component",
            ));
        }
    }
    if let Some(reading) = &input.latest_reading {
        if reading.vehicle_id != input.component.vehicle_id
            || reading.reading_date > input.as_of_date
        {
            return Err(invalid(
                "latestReading",
                "Reading does not apply at the evaluation date",
            ));
        }
    }
    for baseline in &input.baselines {
        baseline.validate()?;
        if baseline.vehicle_component_id != input.component.vehicle_component_id
            || baseline
                .date
                .as_ref()
                .is_some_and(|d| *d > input.as_of_date)
        {
            return Err(invalid(
                "baseline",
                "Baseline does not apply at the evaluation date",
            ));
        }
    }
    for baseline in &input.baselines {
        if let (Some(day), Some(km)) = (&baseline.date, baseline.km) {
            if let Some(reading) = &input.latest_reading {
                if (day <= &reading.reading_date && km > reading.km)
                    || (day > &reading.reading_date && km < reading.km)
                {
                    return Err(invalid(
                        "baseline",
                        "Baseline mileage contradicts the reading",
                    ));
                }
            }
            for action in &input.actions {
                if (day <= &action.service_date && km > action.km)
                    || (day > &action.service_date && km < action.km)
                {
                    return Err(invalid(
                        "baseline",
                        "Baseline mileage contradicts an action",
                    ));
                }
            }
        }
    }
    let mut previous: Option<&ProjectionService> = None;
    for action in &input.actions {
        if action.action.vehicle_component_id != input.component.vehicle_component_id
            || action.service_date > input.as_of_date
            || action.action.rule_id.is_some() != action.action.rule_version.is_some()
        {
            return Err(invalid(
                "actions",
                "Action does not apply at the evaluation date",
            ));
        }
        if let Some(prior) = previous {
            if action.service_date < prior.service_date || action.km < prior.km {
                return Err(invalid(
                    "actions",
                    "Actions must be ordered by date and mileage",
                ));
            }
        }
        if let Some(reading) = &input.latest_reading {
            if (action.service_date <= reading.reading_date && action.km > reading.km)
                || (action.service_date > reading.reading_date && action.km < reading.km)
            {
                return Err(invalid("actions", "Action mileage contradicts the reading"));
            }
        }
        previous = Some(action);
    }
    Ok(())
}

fn tracking(baseline: Option<&EffectiveBaseline>) -> TrackingState {
    match baseline.map(|b| b.precision) {
        Some(BaselinePrecision::Exact) => TrackingState::Tracked,
        Some(BaselinePrecision::Approximate) => TrackingState::Estimated,
        _ => TrackingState::Unknown,
    }
}

fn classify(
    progress: Option<f64>,
    partial: bool,
    inspection_without_interval: bool,
) -> ScheduleState {
    if inspection_without_interval {
        return ScheduleState::InspectionRequired;
    }
    match progress {
        Some(p) if p > 1.0 => ScheduleState::Overdue,
        Some(1.0) => ScheduleState::Due,
        _ if partial => ScheduleState::Unknown,
        Some(p) if p >= 0.8 => ScheduleState::DueSoon,
        Some(_) => ScheduleState::NotDue,
        None => ScheduleState::Unknown,
    }
}

pub fn project_maintenance(input: &ProjectionInput) -> DomainResult<MaintenanceProjection> {
    validate(input)?;
    let rule = input.rule.as_ref();
    let strategy = rule
        .map(|r| r.strategy)
        .unwrap_or(if input.user_reference.is_some() {
            Strategy::TheoreticalLifespan
        } else {
            Strategy::Unknown
        });
    let installation_resets: Vec<_> = rule
        .into_iter()
        .flat_map(|r| r.reset_actions.iter().copied())
        .filter(|action| *action == ActionType::Replacement)
        .collect();
    let installation = choose_baseline(input, BaselinePurpose::Installation, &installation_resets)?;
    let schedule = match strategy {
        Strategy::TheoreticalLifespan => installation.clone(),
        Strategy::OfficialInterval | Strategy::Inspection => choose_baseline(
            input,
            BaselinePurpose::Service,
            rule.map(|r| r.reset_actions.as_slice()).unwrap_or(&[]),
        )?,
        Strategy::Unknown => {
            choose_baseline(input, BaselinePurpose::Service, &[])?.or_else(|| installation.clone())
        }
    };
    let supported = rule.is_some_and(|r| supported_evidence(input, r));
    let coolant_history = if input.definition.component_definition_id.0 == "synthetic-uno-coolant" {
        let full_change = choose_baseline(
            input,
            BaselinePurpose::CoolantFullChange,
            &[ActionType::FluidChange],
        )?;
        let elapsed_days = full_change
            .as_ref()
            .and_then(|base| base.date.as_ref())
            .map(|start| {
                date(&input.as_of_date)
                    .signed_duration_since(date(start))
                    .num_days()
            });
        let elapsed_km = full_change
            .as_ref()
            .and_then(|base| base.km)
            .zip(input.latest_reading.as_ref())
            .filter(|(_, reading)| {
                full_change
                    .as_ref()
                    .and_then(|base| base.date.as_ref())
                    .is_none_or(|day| reading.reading_date >= *day)
            })
            .and_then(|(base, reading)| reading.km.get().checked_sub(base.get()));
        Some(CoolantHistory {
            full_change,
            elapsed_days,
            elapsed_km,
        })
    } else {
        None
    };
    if matches!(
        strategy,
        Strategy::OfficialInterval | Strategy::TheoreticalLifespan
    ) && !(strategy == Strategy::TheoreticalLifespan && input.user_reference.is_some())
        && rule.is_some_and(|r| r.interval_km.is_some() || r.interval_months.is_some())
        && !supported
    {
        return Err(invalid(
            "rule",
            "Numerical rule requires verified matching evidence",
        ));
    }
    let interval_km = match strategy {
        Strategy::TheoreticalLifespan => input
            .user_reference
            .as_ref()
            .map(|r| r.lifespan_km)
            .or_else(|| rule.and_then(|r| r.interval_km)),
        Strategy::OfficialInterval => rule.and_then(|r| r.interval_km),
        Strategy::Inspection => rule.filter(|_| supported).and_then(|r| r.interval_km),
        Strategy::Unknown => None,
    };
    let interval_months = match strategy {
        Strategy::OfficialInterval => rule.and_then(|r| r.interval_months),
        Strategy::Inspection => rule.filter(|_| supported).and_then(|r| r.interval_months),
        _ => None,
    };
    let mut distance_progress = None;
    let mut distance_remaining = None;
    if let (Some(interval), Some(base), Some(reading)) = (
        interval_km,
        schedule.as_ref().and_then(|b| b.km),
        input.latest_reading.as_ref(),
    ) {
        let reading_precedes_baseline = schedule
            .as_ref()
            .and_then(|b| b.date.as_ref())
            .is_some_and(|d| reading.reading_date < *d);
        if reading_precedes_baseline {
            if reading.km > base {
                return Err(invalid(
                    "latestReading",
                    "Reading contradicts the schedule baseline",
                ));
            }
        } else {
            if reading.km < base {
                return Err(invalid(
                    "latestReading",
                    "Reading precedes the schedule mileage",
                ));
            }
            let elapsed = reading.km.get() - base.get();
            distance_progress = Some(elapsed as f64 / interval.get() as f64);
            distance_remaining = Some(SignedKilometres::new(
                interval.get() as i64 - elapsed as i64,
            )?);
        }
    }
    let mut calendar_progress = None;
    let mut due_date = None;
    let mut days_remaining = None;
    if let (Some(months), Some(base)) = (
        interval_months,
        schedule.as_ref().and_then(|b| b.date.as_ref()),
    ) {
        let months = u32::try_from(months.get())
            .map_err(|_| invalid("intervalMonths", "Calendar interval is too large"))?;
        let start = date(base);
        let end = start
            .checked_add_months(Months::new(months))
            .ok_or_else(|| invalid("intervalMonths", "Due date is outside the supported range"))?;
        let end_civil = CivilDate::parse(&end.format("%Y-%m-%d").to_string())?;
        let elapsed = date(&input.as_of_date)
            .signed_duration_since(start)
            .num_days();
        calendar_progress =
            Some(elapsed as f64 / end.signed_duration_since(start).num_days() as f64);
        days_remaining = Some(
            end.signed_duration_since(date(&input.as_of_date))
                .num_days(),
        );
        due_date = Some(end_civil);
    }
    let partial = (interval_km.is_some() && distance_progress.is_none())
        || (interval_months.is_some() && calendar_progress.is_none());
    let progress = match (distance_progress, calendar_progress) {
        (Some(a), Some(b)) => Some(a.max(b)),
        (a, b) => a.or(b),
    };
    let state = classify(
        progress,
        partial,
        strategy == Strategy::Inspection && interval_km.is_none() && interval_months.is_none(),
    );
    let (label, color) = match state {
        ScheduleState::Unknown => ("Unknown", "gray"),
        ScheduleState::NotDue => ("Not due", "green"),
        ScheduleState::DueSoon => ("Approaching reference", "amber"),
        ScheduleState::Due => ("Reference reached", "red"),
        ScheduleState::Overdue => ("Reference exceeded", "red"),
        ScheduleState::InspectionRequired => ("Inspection required", "amber"),
    };
    let label = if strategy == Strategy::OfficialInterval {
        match state {
            ScheduleState::DueSoon => "Due soon",
            ScheduleState::Due => "Due",
            ScheduleState::Overdue => "Overdue",
            _ => label,
        }
    } else if strategy == Strategy::Inspection {
        match state {
            ScheduleState::NotDue => "Inspection not due",
            ScheduleState::DueSoon => "Inspection approaching",
            ScheduleState::Due => "Inspection due",
            ScheduleState::Overdue => "Inspection overdue",
            _ => label,
        }
    } else {
        label
    };
    let visible_progress = if strategy == Strategy::Inspection {
        None
    } else {
        progress
    };
    let visible_distance = if strategy == Strategy::Inspection {
        None
    } else {
        distance_progress
    };
    let visible_calendar = if strategy == Strategy::Inspection {
        None
    } else {
        calendar_progress
    };
    let evidence_class =
        if strategy == Strategy::TheoreticalLifespan && input.user_reference.is_some() {
            EvidenceClass::UserAssumption
        } else {
            rule.map(|r| r.evidence_class)
                .unwrap_or(EvidenceClass::Unknown)
        };
    let projection = Projection {
        vehicle_component_id: input.component.vehicle_component_id.clone(),
        as_of_date: input.as_of_date.clone(),
        tracking_state: tracking(schedule.as_ref().or(installation.as_ref())),
        schedule_state: state,
        strategy,
        baseline: schedule.as_ref().and_then(|b| b.declaration.clone()),
        schedule_baseline: schedule.clone(),
        evidence_class,
        mileage_is_stale: input
            .latest_reading
            .as_ref()
            .is_some_and(|r| r.reading_date < input.as_of_date),
        reference: input.rule.clone(),
        user_reference: input.user_reference.clone(),
        source: input.source.clone(),
        latest_reading: input.latest_reading.clone(),
        latest_service: input.actions.last().cloned(),
        latest_inspection: input
            .actions
            .iter()
            .rev()
            .find(|a| a.action.r#type == ActionType::Inspection)
            .cloned(),
        progress: visible_progress.map(|p| p * 100.0),
        distance_remaining_km: distance_remaining,
        days_remaining,
        due_date,
        partial_coverage: partial,
        coolant_history,
    };
    Ok(MaintenanceProjection {
        projection,
        schedule_baseline: schedule,
        installation_baseline: installation,
        distance_progress: visible_distance.map(|p| p * 100.0),
        calendar_progress: visible_calendar.map(|p| p * 100.0),
        bar_progress: visible_progress.map(|p| (p * 100.0).clamp(0.0, 100.0)),
        label: label.to_owned(),
        color: color.to_owned(),
        mileage_is_stale: input
            .latest_reading
            .as_ref()
            .is_some_and(|r| r.reading_date < input.as_of_date),
        evidence_class,
    })
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoolantReference {
    pub name: String,
    pub vehicle_component_id: VehicleComponentId,
    pub interval_km: Option<IntervalKm>,
    pub interval_months: Option<IntervalMonths>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredCoolantComparison {
    pub id: String,
    pub reference: CoolantReference,
    pub revision: u64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct CoolantRule {
    pub rule: ReferenceRule,
    pub source: Source,
    pub template_id: TemplateId,
    pub template_version: Version,
    pub variant: String,
    pub conditions: Option<String>,
    pub fill: FluidDetails,
    pub compatible_additions: Vec<FluidDetails>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct CoolantProjectionInput {
    pub history: ProjectionInput,
    pub template_id: TemplateId,
    pub template_version: Version,
    pub variant: String,
    pub conditions: Option<String>,
    pub official_rule: Option<CoolantRule>,
    pub comparisons: Vec<CoolantReference>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoolantInterval {
    pub target_km: Option<Kilometres>,
    pub remaining_km: Option<SignedKilometres>,
    pub target_date: Option<CivilDate>,
    pub remaining_days: Option<i64>,
    pub distance_percent: Option<f64>,
    pub calendar_percent: Option<f64>,
    pub consumed_percent: Option<f64>,
    pub partial_coverage: bool,
    pub state: ScheduleState,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoolantComparison {
    pub reference: CoolantReference,
    pub evidence_class: EvidenceClass,
    pub interval: CoolantInterval,
    pub unrepresentable: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoolantProjection {
    pub history: CoolantHistory,
    pub reading_date: Option<CivilDate>,
    pub mileage_is_stale: bool,
    pub official: Option<CoolantInterval>,
    pub eligibility: CoolantEligibility,
    pub fill: Option<ProjectionService>,
    pub additions: Vec<ProjectionService>,
    pub official_rule: Option<ReferenceRule>,
    pub official_source: Option<Source>,
    pub comparisons: Vec<CoolantComparison>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum CoolantEligibility {
    NoRule,
    RuleMismatch,
    MissingFullChange,
    FillMismatch,
    AmbiguousAddition,
    IncompatibleAddition,
    Applicable,
    Unrepresentable,
}

fn same_fluid_characteristics(a: &FluidDetails, b: &FluidDetails) -> bool {
    a.contents == b.contents
        && a.product == b.product
        && a.product_form == b.product_form
        && a.concentration_percent == b.concentration_percent
        && a.concentration_basis == b.concentration_basis
        && a.water_type == b.water_type
        && a.water_details == b.water_details
}

fn coolant_interval(
    history: &CoolantHistory,
    as_of: &CivilDate,
    km: Option<IntervalKm>,
    months: Option<IntervalMonths>,
) -> DomainResult<CoolantInterval> {
    let target_km = history
        .full_change
        .as_ref()
        .and_then(|b| b.km)
        .zip(km)
        .map(|(base, interval)| {
            base.get()
                .checked_add(interval.get())
                .ok_or_else(|| invalid("intervalKm", "Target mileage is too large"))
                .and_then(Kilometres::new)
        })
        .transpose()?;
    let remaining_km = history
        .elapsed_km
        .zip(km)
        .map(|(elapsed, interval)| SignedKilometres::new(interval.get() as i64 - elapsed as i64))
        .transpose()?;
    let distance_percent = history
        .elapsed_km
        .zip(km)
        .map(|(elapsed, interval)| elapsed as f64 * 100.0 / interval.get() as f64);
    let mut target_date = None;
    let mut remaining_days = None;
    let mut calendar_percent = None;
    if let Some((start, interval)) = history
        .full_change
        .as_ref()
        .and_then(|b| b.date.as_ref())
        .zip(months)
    {
        let count = u32::try_from(interval.get())
            .map_err(|_| invalid("intervalMonths", "Calendar interval is too large"))?;
        let start = date(start);
        let end = start
            .checked_add_months(Months::new(count))
            .ok_or_else(|| invalid("intervalMonths", "Due date is outside the supported range"))?;
        target_date = Some(CivilDate::parse(&end.format("%Y-%m-%d").to_string())?);
        remaining_days = Some(end.signed_duration_since(date(as_of)).num_days());
        calendar_percent = Some(
            date(as_of).signed_duration_since(start).num_days() as f64 * 100.0
                / end.signed_duration_since(start).num_days() as f64,
        );
    }
    let partial_coverage = (km.is_some() && distance_percent.is_none())
        || (months.is_some() && calendar_percent.is_none());
    let consumed_percent = match (distance_percent, calendar_percent) {
        (Some(a), Some(b)) => Some(a.max(b)),
        (a, b) => a.or(b),
    };
    Ok(CoolantInterval {
        target_km,
        remaining_km,
        target_date,
        remaining_days,
        distance_percent,
        calendar_percent,
        consumed_percent,
        partial_coverage,
        state: classify(consumed_percent.map(|p| p / 100.0), partial_coverage, false),
    })
}

fn coolant_interval_with_partial_coverage(
    history: &CoolantHistory,
    as_of: &CivilDate,
    km: Option<IntervalKm>,
    months: Option<IntervalMonths>,
) -> DomainResult<(CoolantInterval, bool)> {
    match coolant_interval(history, as_of, km, months) {
        Ok(interval) => Ok((interval, false)),
        Err(_) => {
            let distance = coolant_interval(history, as_of, km, None);
            let calendar = coolant_interval(history, as_of, None, months);
            let mut interval = match (distance, calendar) {
                (Ok(value), Err(_)) | (Err(_), Ok(value)) => value,
                _ => coolant_interval(history, as_of, None, None)?,
            };
            interval.partial_coverage = true;
            interval.state = classify(interval.consumed_percent.map(|p| p / 100.0), true, false);
            Ok((interval, true))
        }
    }
}

fn coolant_rule_applies(
    input: &CoolantProjectionInput,
    history: &CoolantHistory,
    candidate: &CoolantRule,
) -> CoolantEligibility {
    let rule = &candidate.rule;
    let source = &candidate.source;
    if candidate.template_id != input.template_id
        || candidate.template_version != input.template_version
        || candidate.variant.trim().is_empty()
        || candidate.variant != input.variant
        || candidate.conditions != input.conditions
        || rule.conditions != candidate.conditions
        || source.conditions != candidate.conditions
        || source.variant.as_deref() != Some(candidate.variant.as_str())
        || rule.component_definition_id != input.history.definition.component_definition_id
        || rule.usage_profile != input.history.usage_profile
        || rule.usage_profile == UsageProfile::Unknown
        || rule.strategy != Strategy::OfficialInterval
        || rule.evidence_class != EvidenceClass::Official
        || rule.review_status != ReviewStatus::Verified
        || source.review_status != ReviewStatus::Verified
        || source.evidence_class != EvidenceClass::Official
        || rule.source_id.as_ref() != Some(&source.source_id)
        || (rule.interval_km.is_none() && rule.interval_months.is_none())
        || !rule.reset_actions.contains(&ActionType::FluidChange)
        || candidate.fill.operation != FluidOperation::FullChange
        || candidate.fill.validate().is_err()
    {
        return CoolantEligibility::RuleMismatch;
    }
    let Some(base) = &history.full_change else {
        return CoolantEligibility::MissingFullChange;
    };
    let Some(action) = &base.action else {
        return CoolantEligibility::FillMismatch;
    };
    if !action.action.fluid_details.as_ref().is_some_and(|details| {
        details.operation == FluidOperation::FullChange
            && details.validate().is_ok()
            && same_fluid_characteristics(details, &candidate.fill)
    }) {
        return CoolantEligibility::FillMismatch;
    }
    for addition in input
        .history
        .actions
        .iter()
        .filter(|a| a.action.r#type == ActionType::FluidTopUp)
    {
        if addition.service_date < action.service_date || addition.km < action.km {
            continue;
        }
        if addition.service_date == action.service_date && addition.km == action.km {
            return CoolantEligibility::AmbiguousAddition;
        }
        if !addition
            .action
            .fluid_details
            .as_ref()
            .is_some_and(|details| {
                details.operation == FluidOperation::TopUp
                    && details.validate().is_ok()
                    && candidate.compatible_additions.iter().any(|allowed| {
                        allowed.operation == FluidOperation::TopUp
                            && allowed.validate().is_ok()
                            && same_fluid_characteristics(details, allowed)
                    })
            })
        {
            return CoolantEligibility::IncompatibleAddition;
        }
    }
    CoolantEligibility::Applicable
}

pub fn project_coolant(input: &CoolantProjectionInput) -> DomainResult<CoolantProjection> {
    let mut factual = input.history.clone();
    factual.rule = None;
    factual.source = None;
    factual.user_reference = None;
    if factual.definition.component_definition_id.0 != "synthetic-uno-coolant"
        || factual.definition.template_id != input.template_id
        || factual.definition.template_version != input.template_version
        || input.variant.trim().is_empty()
    {
        return Err(invalid(
            "component",
            "Coolant and pinned template do not match",
        ));
    }
    let history = project_maintenance(&factual)?
        .projection
        .coolant_history
        .expect("coolant component");
    let mut eligibility = input
        .official_rule
        .as_ref()
        .map(|rule| coolant_rule_applies(input, &history, rule))
        .unwrap_or(CoolantEligibility::NoRule);
    let eligible = input
        .official_rule
        .as_ref()
        .filter(|_| eligibility == CoolantEligibility::Applicable);
    let official = if let Some(rule) = eligible {
        let (interval, unrepresentable) = coolant_interval_with_partial_coverage(
            &history,
            &factual.as_of_date,
            rule.rule.interval_km,
            rule.rule.interval_months,
        )?;
        if unrepresentable {
            eligibility = CoolantEligibility::Unrepresentable;
        }
        Some(interval)
    } else {
        None
    };
    let fill = history
        .full_change
        .as_ref()
        .and_then(|base| base.action.clone());
    let additions = factual
        .actions
        .iter()
        .filter(|item| {
            item.action.r#type == ActionType::FluidTopUp
                && history.full_change.as_ref().is_none_or(|base| {
                    base.date
                        .as_ref()
                        .is_none_or(|day| &item.service_date >= day)
                        && base.km.is_none_or(|km| item.km >= km)
                })
        })
        .cloned()
        .collect();
    let mut comparisons = Vec::new();
    for reference in &input.comparisons {
        required(&reference.name, "name")?;
        if reference.vehicle_component_id != factual.component.vehicle_component_id {
            return Err(invalid(
                "userReference",
                "Reference belongs to another component",
            ));
        }
        if reference.interval_km.is_none() && reference.interval_months.is_none() {
            return Err(invalid(
                "userReference",
                "Reference requires a distance or calendar interval",
            ));
        }
        let (interval, unrepresentable) = coolant_interval_with_partial_coverage(
            &history,
            &factual.as_of_date,
            reference.interval_km,
            reference.interval_months,
        )?;
        comparisons.push(CoolantComparison {
            reference: reference.clone(),
            evidence_class: EvidenceClass::UserAssumption,
            interval,
            unrepresentable,
        });
    }
    Ok(CoolantProjection {
        history,
        eligibility,
        fill,
        additions,
        reading_date: factual
            .latest_reading
            .as_ref()
            .map(|r| r.reading_date.clone()),
        mileage_is_stale: factual
            .latest_reading
            .as_ref()
            .is_some_and(|r| r.reading_date < factual.as_of_date),
        official,
        official_rule: eligible.map(|r| r.rule.clone()),
        official_source: eligible.map(|r| r.source.clone()),
        comparisons,
    })
}
