use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::{
    error, required, validate_not_future, CivilDate, DomainResult, ErrorCode, Kilometres, Revision,
    RotationId, VehicleComponentId, VehicleId,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TirePosition {
    Fl,
    Fr,
    Rl,
    Rr,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TireAssignment {
    pub position: TirePosition,
    pub vehicle_component_id: VehicleComponentId,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TireAssignmentState {
    pub vehicle_id: VehicleId,
    pub revision: Revision,
    pub assignments: Vec<TireAssignment>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TireRotation {
    pub rotation_id: RotationId,
    pub vehicle_id: VehicleId,
    pub rotation_date: CivilDate,
    pub km: Kilometres,
    pub notes: Option<String>,
    pub revision: Revision,
    pub assignment_revision: Revision,
    pub before: Vec<TireAssignment>,
    pub after: Vec<TireAssignment>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordTireRotationRequest {
    pub vehicle_id: VehicleId,
    pub expected_revision: Revision,
    pub rotation_date: CivilDate,
    pub km: Kilometres,
    pub notes: Option<String>,
    pub before: Vec<TireAssignment>,
    pub after: Vec<TireAssignment>,
}

fn validate_assignments(assignments: &[TireAssignment], field: &str) -> DomainResult<()> {
    let mut positions = HashSet::new();
    let mut components = HashSet::new();
    if assignments.len() != 4 {
        return Err(error(
            ErrorCode::InvalidValue,
            field,
            "Four assignments are required",
        ));
    }
    for assignment in assignments {
        required(&assignment.vehicle_component_id.0, field)?;
        if !positions.insert(assignment.position)
            || !components.insert(&assignment.vehicle_component_id)
        {
            return Err(error(
                ErrorCode::InvalidValue,
                field,
                "Positions and tires must be unique",
            ));
        }
    }
    Ok(())
}

impl TireAssignmentState {
    pub fn validate(&self) -> DomainResult<()> {
        required(&self.vehicle_id.0, "vehicleId")?;
        validate_assignments(&self.assignments, "assignments")
    }
}

impl RecordTireRotationRequest {
    pub fn validate(&self, today: &CivilDate) -> DomainResult<()> {
        required(&self.vehicle_id.0, "vehicleId")?;
        validate_not_future(&self.rotation_date, today, "rotationDate")?;
        validate_assignments(&self.before, "before")?;
        validate_assignments(&self.after, "after")?;
        let before: HashSet<_> = self
            .before
            .iter()
            .map(|item| &item.vehicle_component_id)
            .collect();
        let after: HashSet<_> = self
            .after
            .iter()
            .map(|item| &item.vehicle_component_id)
            .collect();
        if before != after {
            return Err(error(
                ErrorCode::InvalidValue,
                "after",
                "Rotation must preserve the same tires",
            ));
        }
        if self
            .before
            .iter()
            .all(|item| self.after.iter().any(|other| item == other))
        {
            return Err(error(
                ErrorCode::InvalidValue,
                "after",
                "Rotation must change positions",
            ));
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CorrectTireRotationRequest {
    pub rotation_id: RotationId,
    pub expected_rotation_revision: Revision,
    pub replacement: RecordTireRotationRequest,
    pub reason: String,
}

impl CorrectTireRotationRequest {
    pub fn validate(&self, today: &CivilDate) -> DomainResult<()> {
        required(&self.rotation_id.0, "rotationId")?;
        required(&self.reason, "reason")?;
        self.replacement.validate(today)
    }
}
