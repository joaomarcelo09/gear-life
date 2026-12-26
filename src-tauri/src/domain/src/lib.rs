pub mod catalog;
pub mod fluid;
pub use fluid::*;
pub mod model;
pub mod tire;
pub use tire::*;

use chrono::{DateTime, NaiveDate};
use serde::{Deserialize, Serialize};

pub const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DomainError {
    pub code: ErrorCode,
    pub field: Option<String>,
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    InvalidValue,
    OutOfRange,
    Required,
    FutureDate,
    NotFound,
    RevisionConflict,
    ChronologyConflict,
}

pub type DomainResult<T> = Result<T, DomainError>;

fn error(code: ErrorCode, field: &str, message: &str) -> DomainError {
    DomainError {
        code,
        field: Some(field.to_owned()),
        message: message.to_owned(),
    }
}

pub fn required(value: &str, field: &str) -> DomainResult<()> {
    if value.trim().is_empty() {
        return Err(error(ErrorCode::Required, field, "Value is required"));
    }
    Ok(())
}

macro_rules! identifier {
    ($($name:ident),+ $(,)?) => {$ (
        #[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
        #[serde(transparent)]
        pub struct $name(pub String);
    )+};
}
identifier!(
    TemplateId,
    ComponentDefinitionId,
    SourceId,
    RuleId,
    VehicleId,
    VehicleComponentId,
    ReadingId,
    EventId,
    ActionId,
    BaselineId,
    ReferenceId,
    AuditId,
    AssetId,
    MeshId,
    RotationId
);

macro_rules! integer {
    ($name:ident, $positive:expr) => {
        #[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
        #[serde(try_from = "u64", into = "u64")]
        pub struct $name(u64);
        impl $name {
            pub fn new(value: u64) -> DomainResult<Self> {
                if value > MAX_SAFE_INTEGER || ($positive && value == 0) {
                    return Err(error(
                        ErrorCode::OutOfRange,
                        stringify!($name),
                        "Value is outside the allowed range",
                    ));
                }
                Ok(Self(value))
            }
            pub fn get(self) -> u64 {
                self.0
            }
        }
        impl TryFrom<u64> for $name {
            type Error = DomainError;
            fn try_from(value: u64) -> DomainResult<Self> {
                Self::new(value)
            }
        }
        impl From<$name> for u64 {
            fn from(value: $name) -> u64 {
                value.0
            }
        }
    };
}
integer!(Kilometres, false);
integer!(BrlCents, false);
integer!(IntervalKm, true);
integer!(IntervalMonths, true);
integer!(Revision, false);
integer!(Version, true);

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(try_from = "i64", into = "i64")]
pub struct SignedKilometres(i64);
impl SignedKilometres {
    pub fn new(value: i64) -> DomainResult<Self> {
        if !(-(MAX_SAFE_INTEGER as i64)..=(MAX_SAFE_INTEGER as i64)).contains(&value) {
            return Err(error(
                ErrorCode::OutOfRange,
                "SignedKilometres",
                "Value is outside the allowed range",
            ));
        }
        Ok(Self(value))
    }
    pub fn get(self) -> i64 {
        self.0
    }
}
impl TryFrom<i64> for SignedKilometres {
    type Error = DomainError;
    fn try_from(value: i64) -> DomainResult<Self> {
        Self::new(value)
    }
}
impl From<SignedKilometres> for i64 {
    fn from(value: SignedKilometres) -> i64 {
        value.0
    }
}

impl std::fmt::Display for DomainError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message)
    }
}
impl std::error::Error for DomainError {}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct CivilDate(String);
impl CivilDate {
    pub fn parse(value: &str) -> DomainResult<Self> {
        let date = NaiveDate::parse_from_str(value, "%Y-%m-%d")
            .map_err(|_| error(ErrorCode::InvalidValue, "date", "Invalid calendar date"))?;
        if date.format("%Y-%m-%d").to_string() != value || value.len() != 10 {
            return Err(error(
                ErrorCode::InvalidValue,
                "date",
                "Expected ISO calendar date",
            ));
        }
        Ok(Self(value.to_owned()))
    }
    pub fn as_str(&self) -> &str {
        &self.0
    }
}
impl TryFrom<String> for CivilDate {
    type Error = DomainError;
    fn try_from(value: String) -> DomainResult<Self> {
        Self::parse(&value)
    }
}
impl From<CivilDate> for String {
    fn from(value: CivilDate) -> Self {
        value.0
    }
}
pub fn validate_not_future(date: &CivilDate, today: &CivilDate, field: &str) -> DomainResult<()> {
    if date > today {
        return Err(error(
            ErrorCode::FutureDate,
            field,
            "Date cannot be in the future",
        ));
    }
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct Timestamp(String);
impl TryFrom<String> for Timestamp {
    type Error = DomainError;
    fn try_from(value: String) -> DomainResult<Self> {
        DateTime::parse_from_rfc3339(&value).map_err(|_| {
            error(
                ErrorCode::InvalidValue,
                "timestamp",
                "Invalid RFC 3339 timestamp",
            )
        })?;
        Ok(Self(value))
    }
}
impl From<Timestamp> for String {
    fn from(value: Timestamp) -> Self {
        value.0
    }
}

macro_rules! enumeration {
    ($name:ident { $($variant:ident),+ $(,)? }) => {
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
        #[serde(rename_all = "SCREAMING_SNAKE_CASE")]
        pub enum $name { $($variant),+ }
    };
}
enumeration!(ActionType {
    Replacement,
    FluidChange,
    FluidTopUp,
    FluidExistingFill,
    Inspection,
    Repair,
    Lubrication
});
enumeration!(Strategy {
    OfficialInterval,
    TheoreticalLifespan,
    Inspection,
    Unknown
});
enumeration!(UsageProfile {
    Normal,
    Severe,
    Unknown
});
enumeration!(TrackingState {
    Unknown,
    Estimated,
    Tracked
});
enumeration!(ScheduleState {
    Unknown,
    NotDue,
    DueSoon,
    Due,
    Overdue,
    InspectionRequired
});
enumeration!(EvidenceClass {
    Official,
    TechnicalEstimate,
    UserAssumption,
    Unknown
});
enumeration!(ReviewStatus {
    Draft,
    Verified,
    Rejected
});
enumeration!(BaselinePrecision {
    Exact,
    Approximate,
    Unknown
});
enumeration!(BaselinePurpose {
    Installation,
    Service,
    CoolantFullChange
});
enumeration!(BaselineOrigin {
    UserDeclaration,
    MaintenanceAction
});
enumeration!(EntityType {
    Vehicle,
    OdometerReading,
    MaintenanceEvent,
    MaintenanceAction,
    BaselineDeclaration,
    UserReference,
    CoolantComparison,
    TireRotation
});

macro_rules! model {
    ($name:ident { $($(#[$attr:meta])* $field:ident : $ty:ty),* $(,)? }) => {
        #[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
        #[serde(rename_all = "camelCase")]
        pub struct $name { $($(#[$attr])* pub $field: $ty),* }
    };
}
model!(VehicleTemplate { template_id: TemplateId, version: Version, make: String, model: String, model_year: u16, engine: String, body: String, market: String, variant: String, asset_id: Option<AssetId>, review_status: ReviewStatus });
model!(ComponentDefinition { component_definition_id: ComponentDefinitionId, template_id: TemplateId, template_version: Version, parent_id: Option<ComponentDefinitionId>, system: String, display_name: String, position: Option<String>, mesh_ids: Vec<MeshId>, applicability: String });
model!(Source { source_id: SourceId, title: String, url_or_document_id: String, section_or_page: Option<String>, variant: Option<String>, conditions: Option<String>, retrieved_on: CivilDate, evidence_class: EvidenceClass, review_status: ReviewStatus, notes: Option<String> });
model!(CoolantRuleEvidence { template_id: TemplateId, template_version: Version, variant: String, fill: FluidDetails, compatible_additions: Vec<FluidDetails> });
model!(ReferenceRule { #[serde(default, skip_serializing_if = "Option::is_none")] coolant_evidence: Option<CoolantRuleEvidence>, rule_id: RuleId, version: Version, component_definition_id: ComponentDefinitionId, strategy: Strategy, interval_km: Option<IntervalKm>, interval_months: Option<IntervalMonths>, reset_actions: Vec<ActionType>, usage_profile: UsageProfile, source_id: Option<SourceId>, evidence_class: EvidenceClass, review_status: ReviewStatus, conditions: Option<String> });
model!(Vehicle { vehicle_id: VehicleId, nickname: String, template_id: TemplateId, template_version: Version, usage_profile: Option<UsageProfile>, created_at: Timestamp, revision: Revision });
model!(VehicleComponent {
    vehicle_component_id: VehicleComponentId,
    vehicle_id: VehicleId,
    component_definition_id: ComponentDefinitionId,
    template_version: Version
});
model!(OdometerReading {
    reading_id: ReadingId,
    vehicle_id: VehicleId,
    reading_date: CivilDate,
    km: Kilometres,
    created_at: Timestamp,
    revision: Revision
});
model!(MaintenanceEvent { event_id: EventId, vehicle_id: VehicleId, service_date: CivilDate, km: Kilometres, cost_cents: Option<BrlCents>, notes: Option<String>, evidence_reference: Option<String>, created_at: Timestamp, revision: Revision });
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Measurement {
    pub test_name: String,
    pub method: String,
    pub value: f64,
    pub unit: String,
    pub conditions: Option<String>,
    pub evidence_reference: Option<String>,
    #[serde(default = "unknown_confidence")]
    pub confidence: String,
    pub group: Option<String>,
    pub fill_period: Option<String>,
    pub additions: Option<String>,
}
fn unknown_confidence() -> String {
    "UNKNOWN".into()
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaintenanceAction {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub measurement: Option<Measurement>,
    pub action_id: ActionId,
    pub event_id: EventId,
    pub vehicle_component_id: VehicleComponentId,
    pub r#type: ActionType,
    pub findings: Option<String>,
    pub baseline_precision: BaselinePrecision,
    pub rule_id: Option<RuleId>,
    pub rule_version: Option<Version>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fluid_details: Option<FluidDetails>,
}
model!(BaselineDeclaration { baseline_id: BaselineId, vehicle_component_id: VehicleComponentId, purpose: BaselinePurpose, date: Option<CivilDate>, km: Option<Kilometres>, precision: BaselinePrecision, origin: BaselineOrigin, created_at: Timestamp, revision: Revision });
model!(UserReference {
    reference_id: ReferenceId,
    vehicle_component_id: VehicleComponentId,
    lifespan_km: IntervalKm,
    created_at: Timestamp,
    revision: Revision
});
model!(CorrectionAudit {
    audit_id: AuditId,
    entity_type: EntityType,
    entity_id: String,
    prior_revision: Revision,
    new_revision: Revision,
    prior_values: serde_json::Value,
    new_values: serde_json::Value,
    reason: String,
    corrected_at: Timestamp
});
model!(Preferences {
    schema_version: Version,
    display_preferences: serde_json::Value,
    reduced_motion: bool
});
model!(ComponentCounts {
    total: u64,
    tracked: u64,
    due: u64,
    unknown: u64
});
model!(VehicleSummary {
    vehicle: Vehicle,
    template: VehicleTemplate,
    latest_km: Kilometres,
    reading_date: CivilDate,
    component_counts: ComponentCounts
});
model!(ComponentInstance {
    component: VehicleComponent,
    definition: ComponentDefinition
});
model!(ProjectionService {
    action: MaintenanceAction,
    service_date: CivilDate,
    km: Kilometres
});
model!(Projection { vehicle_component_id: VehicleComponentId, as_of_date: CivilDate, tracking_state: TrackingState, schedule_state: ScheduleState, strategy: Strategy, baseline: Option<BaselineDeclaration>, schedule_baseline: Option<EffectiveBaseline>, evidence_class: EvidenceClass, mileage_is_stale: bool, reference: Option<ReferenceRule>, user_reference: Option<UserReference>, source: Option<Source>, latest_reading: Option<OdometerReading>, latest_service: Option<ProjectionService>, latest_inspection: Option<ProjectionService>, progress: Option<f64>, distance_remaining_km: Option<SignedKilometres>, days_remaining: Option<i64>, due_date: Option<CivilDate>, partial_coverage: bool, #[serde(default, skip_serializing_if = "Option::is_none")] coolant_history: Option<CoolantHistory> });
model!(HistoryEntry { event: MaintenanceEvent, actions: Vec<MaintenanceAction> });
model!(HistoryTotals {
    event_count: u64,
    cost_cents: BrlCents,
    events_with_cost: u64
});

model!(ListVehiclesRequest {});
model!(ListVehiclesResponse { vehicles: Vec<VehicleSummary> });
model!(ListVehicleTemplatesRequest {});
model!(ListVehicleTemplatesResponse { templates: Vec<VehicleTemplate> });
model!(CreateVehicleRequest { template_id: TemplateId, template_version: Version, nickname: String, current_km: Kilometres, reading_date: CivilDate, usage_profile: Option<UsageProfile> });
model!(CreateVehicleResponse {
    vehicle: VehicleSummary
});
model!(GetVehicleRequest {
    vehicle_id: VehicleId
});
model!(GetVehicleResponse {
    vehicle: VehicleSummary
});
model!(ListComponentsRequest { vehicle_id: VehicleId, system: Option<String>, search: Option<String> });
model!(ListComponentsResponse { components: Vec<ComponentInstance> });
model!(GetComponentProjectionRequest { vehicle_component_id: VehicleComponentId, as_of_date: Option<CivilDate> });
model!(GetComponentProjectionResponse {
    projection: Projection
});
model!(GetVehicleProjectionsRequest { vehicle_id: VehicleId, as_of_date: Option<CivilDate> });
model!(GetVehicleProjectionsResponse { projections: Vec<Projection>, counts: ComponentCounts });
model!(DeclareBaselineRequest { vehicle_component_id: VehicleComponentId, purpose: BaselinePurpose, date: Option<CivilDate>, km: Option<Kilometres>, precision: BaselinePrecision });
model!(DeclareBaselineResponse {
    baseline: BaselineDeclaration
});
model!(SetUserReferenceRequest {
    vehicle_component_id: VehicleComponentId,
    lifespan_km: IntervalKm
});
model!(SetUserReferenceResponse {
    user_reference: UserReference
});
model!(ClearUserReferenceRequest {
    vehicle_component_id: VehicleComponentId
});
model!(ClearUserReferenceResponse {});
model!(RecordOdometerRequest {
    vehicle_id: VehicleId,
    reading_date: CivilDate,
    kilometres: Kilometres
});
model!(RecordOdometerResponse {
    reading: OdometerReading,
    vehicle: VehicleSummary
});
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaintenanceActionInput {
    pub vehicle_component_id: VehicleComponentId,
    pub r#type: ActionType,
    pub findings: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fluid_details: Option<FluidDetails>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub measurement: Option<Measurement>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub baseline_precision: Option<BaselinePrecision>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rule_id: Option<RuleId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rule_version: Option<Version>,
}
model!(RecordMaintenanceRequest { vehicle_id: VehicleId, service_date: CivilDate, kilometres: Kilometres, cost_cents: Option<BrlCents>, notes: Option<String>, evidence_reference: Option<String>, actions: Vec<MaintenanceActionInput> });
model!(RecordMaintenanceResponse { event: MaintenanceEvent, actions: Vec<MaintenanceAction>, affected_component_ids: Vec<VehicleComponentId> });
model!(Pagination {
    offset: u32,
    limit: u32
});
model!(ListMaintenanceHistoryRequest { vehicle_id: VehicleId, component_id: Option<VehicleComponentId>, action_type: Option<ActionType>, from_date: Option<CivilDate>, to_date: Option<CivilDate>, pagination: Option<Pagination> });
model!(ListMaintenanceHistoryResponse { entries: Vec<HistoryEntry>, totals: HistoryTotals });
macro_rules! replacement_model {
    ($name:ident { $($field:ident : $ty:ty),* $(,)? }) => {
        #[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        pub struct $name { $(pub $field: $ty),* }
    };
}
replacement_model!(VehicleReplacement { nickname: String, usage_profile: Option<UsageProfile> });
replacement_model!(OdometerReadingReplacement {
    reading_date: CivilDate,
    km: Kilometres
});
replacement_model!(MaintenanceEventReplacement { service_date: CivilDate, km: Kilometres, cost_cents: Option<BrlCents>, notes: Option<String>, evidence_reference: Option<String> });
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MaintenanceActionReplacement {
    #[serde(
        default,
        deserialize_with = "present_measurement",
        skip_serializing_if = "Option::is_none"
    )]
    pub measurement: Option<Option<Box<Measurement>>>,
    pub vehicle_component_id: VehicleComponentId,
    pub r#type: ActionType,
    pub findings: Option<String>,
    pub baseline_precision: BaselinePrecision,
    pub rule_id: Option<RuleId>,
    pub rule_version: Option<Version>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fluid_details: Option<Box<FluidDetails>>,
}
fn present_measurement<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Option<Box<Measurement>>>, D::Error> {
    Option::<Box<Measurement>>::deserialize(deserializer).map(Some)
}
replacement_model!(BaselineDeclarationReplacement { purpose: BaselinePurpose, date: Option<CivilDate>, km: Option<Kilometres>, precision: BaselinePrecision, origin: BaselineOrigin });
replacement_model!(UserReferenceReplacement {
    lifespan_km: IntervalKm
});

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ReplacementValues {
    Vehicle(VehicleReplacement),
    OdometerReading(OdometerReadingReplacement),
    MaintenanceEvent(MaintenanceEventReplacement),
    MaintenanceAction(MaintenanceActionReplacement),
    BaselineDeclaration(BaselineDeclarationReplacement),
    UserReference(UserReferenceReplacement),
}

model!(CorrectRecordRequest {
    entity_type: EntityType,
    entity_id: String,
    expected_revision: Revision,
    replacement_values: ReplacementValues,
    reason: String
});
model!(CorrectRecordResponse { revision: Revision, audit_id: AuditId, affected_entity_ids: Vec<String> });
model!(ExportBackupRequest {
    destination: String
});
model!(ExportBackupResponse {
    destination: String,
    schema_version: Version,
    exported_at: Timestamp
});

impl CreateVehicleRequest {
    pub fn validate(&self, today: &CivilDate) -> DomainResult<()> {
        required(&self.template_id.0, "templateId")?;
        required(&self.nickname, "nickname")?;
        validate_not_future(&self.reading_date, today, "readingDate")
    }
}
impl RecordOdometerRequest {
    pub fn validate(&self, today: &CivilDate) -> DomainResult<()> {
        required(&self.vehicle_id.0, "vehicleId")?;
        validate_not_future(&self.reading_date, today, "readingDate")
    }
}
impl Measurement {
    pub fn validate(&self, action_type: ActionType) -> DomainResult<()> {
        if action_type != ActionType::Inspection || !self.value.is_finite() {
            return Err(error(
                ErrorCode::InvalidValue,
                "measurement",
                "Invalid inspection measurement",
            ));
        }
        for (value, field) in [
            (&self.test_name, "testName"),
            (&self.method, "method"),
            (&self.unit, "unit"),
            (&self.confidence, "confidence"),
        ] {
            required(value, field)?;
        }
        for value in [
            &self.conditions,
            &self.evidence_reference,
            &self.group,
            &self.fill_period,
            &self.additions,
        ]
        .into_iter()
        .flatten()
        {
            required(value, "measurement")?;
        }
        Ok(())
    }
}
impl RecordMaintenanceRequest {
    pub fn validate(&self, today: &CivilDate) -> DomainResult<()> {
        required(&self.vehicle_id.0, "vehicleId")?;
        validate_not_future(&self.service_date, today, "serviceDate")?;
        if self.actions.is_empty() {
            return Err(error(
                ErrorCode::Required,
                "actions",
                "At least one action is required",
            ));
        }
        for action in &self.actions {
            required(&action.vehicle_component_id.0, "actions.vehicleComponentId")?;
            action.validate_fluid()?;
            if let Some(measurement) = &action.measurement {
                measurement.validate(action.r#type)?;
            }
        }
        Ok(())
    }
}
impl MaintenanceActionInput {
    pub fn validate_fluid(&self) -> DomainResult<()> {
        let operation = match self.r#type {
            ActionType::FluidChange => Some(FluidOperation::FullChange),
            ActionType::FluidTopUp => Some(FluidOperation::TopUp),
            ActionType::FluidExistingFill => Some(FluidOperation::ExistingFill),
            _ => None,
        };
        match (&self.fluid_details, operation) {
            (Some(details), Some(expected)) if details.operation == expected => details.validate(),
            (None, _)
                if !matches!(
                    self.r#type,
                    ActionType::FluidTopUp | ActionType::FluidExistingFill
                ) =>
            {
                Ok(())
            }
            _ => Err(error(
                ErrorCode::InvalidValue,
                "actions.fluidDetails",
                "Invalid fluid operation",
            )),
        }
    }
}
impl BaselineDeclaration {
    pub fn validate(&self) -> DomainResult<()> {
        if self.date.is_none() && self.km.is_none() {
            return Err(error(
                ErrorCode::Required,
                "baseline",
                "A date or kilometre value is required",
            ));
        }
        Ok(())
    }
}
impl CorrectRecordRequest {
    pub fn validate(&self, today: &CivilDate) -> DomainResult<()> {
        required(&self.entity_id, "entityId")?;
        required(&self.reason, "reason")?;
        match (&self.entity_type, &self.replacement_values) {
            (EntityType::Vehicle, ReplacementValues::Vehicle(value)) => {
                required(&value.nickname, "nickname")
            }
            (EntityType::OdometerReading, ReplacementValues::OdometerReading(value)) => {
                validate_not_future(&value.reading_date, today, "readingDate")
            }
            (EntityType::MaintenanceEvent, ReplacementValues::MaintenanceEvent(value)) => {
                validate_not_future(&value.service_date, today, "serviceDate")
            }
            (EntityType::MaintenanceAction, ReplacementValues::MaintenanceAction(value)) => {
                required(&value.vehicle_component_id.0, "vehicleComponentId")?;
                if let Some(Some(measurement)) = &value.measurement {
                    measurement.validate(value.r#type)?;
                }
                if value.rule_id.is_some() != value.rule_version.is_some() {
                    return Err(error(
                        ErrorCode::InvalidValue,
                        "ruleId",
                        "Rule identifier and version must be supplied together",
                    ));
                }
                if let Some(id) = &value.rule_id {
                    required(&id.0, "ruleId")?;
                }
                Ok(())
            }
            (EntityType::BaselineDeclaration, ReplacementValues::BaselineDeclaration(value)) => {
                if value.date.is_none() && value.km.is_none() {
                    return Err(error(
                        ErrorCode::Required,
                        "baseline",
                        "A date or kilometre value is required",
                    ));
                }
                if let Some(date) = &value.date {
                    validate_not_future(date, today, "date")?;
                }
                Ok(())
            }
            (EntityType::UserReference, ReplacementValues::UserReference(_)) => Ok(()),
            _ => Err(error(
                ErrorCode::InvalidValue,
                "replacementValues",
                "Replacement values do not match entity type",
            )),
        }
    }
}
impl ListMaintenanceHistoryRequest {
    pub fn validate(&self) -> DomainResult<()> {
        required(&self.vehicle_id.0, "vehicleId")?;
        if let (Some(from), Some(to)) = (&self.from_date, &self.to_date) {
            if from > to {
                return Err(error(
                    ErrorCode::InvalidValue,
                    "toDate",
                    "End date precedes start date",
                ));
            }
        }
        if let Some(page) = &self.pagination {
            if page.limit == 0 {
                return Err(error(
                    ErrorCode::OutOfRange,
                    "pagination.limit",
                    "Limit must be positive",
                ));
            }
        }
        Ok(())
    }
}

mod projection;
pub use projection::*;
