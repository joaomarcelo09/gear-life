use super::{
    garage::{id, parse, timestamp},
    Repository, StorageError,
};
pub use gear_life_domain::StoredCoolantComparison;
use gear_life_domain::*;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

fn decode<T: serde::de::DeserializeOwned>(data: &str) -> Result<T, StorageError> {
    serde_json::from_str(data).map_err(|e| StorageError::Catalog(e.to_string()))
}

fn input(
    connection: &Connection,
    component_id: &str,
    date: &CivilDate,
) -> Result<ProjectionInput, StorageError> {
    let row: Option<(String, String, u64, String, String, i64)> = connection.query_row(
        "SELECT c.vehicle_id, c.definition_id, v.template_version, v.usage_profile, d.data, c.snapshot_id FROM vehicle_components c JOIN vehicles v ON v.id=c.vehicle_id JOIN catalog_components d ON d.snapshot_id=c.snapshot_id AND d.external_id=c.definition_id WHERE c.id=?1",
        [component_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))
    ).optional()?;
    let (vehicle, definition_id, version, profile, definition_data, snapshot) =
        row.ok_or(StorageError::NotFound)?;
    let definition_data: Value = decode(&definition_data)?;
    let definition = parse(definition_data["definition"].clone())?;
    let component = parse(
        json!({"vehicleComponentId":component_id,"vehicleId":vehicle,"componentDefinitionId":definition_id,"templateVersion":version}),
    )?;
    let usage_profile = parse(json!(profile))?;
    let rule_data: Option<String> = connection.query_row("SELECT data FROM catalog_rules WHERE snapshot_id=?1 AND component_id=?2 AND json_extract(data,'$.usageProfile')=?3", params![snapshot, definition_id, profile], |r| r.get(0)).optional()?;
    let rule: Option<ReferenceRule> = rule_data.as_deref().map(decode).transpose()?;
    let source_data: Option<String> =
        if let Some(source_id) = rule.as_ref().and_then(|r| r.source_id.as_ref()) {
            connection
                .query_row(
                    "SELECT data FROM catalog_sources WHERE snapshot_id=?1 AND external_id=?2",
                    params![snapshot, source_id.0],
                    |r| r.get(0),
                )
                .optional()?
        } else {
            None
        };
    let source = source_data
        .as_deref()
        .map(|s| {
            let v: Value = decode(s)?;
            parse(v["source"].clone())
        })
        .transpose()?;
    let reading: Option<Value> = connection.query_row("SELECT id, reading_date, km, created_at, revision FROM (SELECT id, reading_date, km, created_at, revision FROM odometer_readings WHERE vehicle_id=?1 UNION ALL SELECT id, service_date, km, json_extract(data,'$.createdAt'), json_extract(data,'$.revision') FROM maintenance_events WHERE vehicle_id=?1 UNION ALL SELECT id, rotation_date, km, rotation_date || 'T00:00:00Z', revision FROM tire_rotations WHERE vehicle_id=?1) WHERE reading_date<=?2 ORDER BY reading_date DESC, km DESC, created_at DESC, id DESC LIMIT 1", params![vehicle,date.as_str()], |r| Ok(json!({"readingId":r.get::<_,String>(0)?,"vehicleId":vehicle,"readingDate":r.get::<_,String>(1)?,"km":r.get::<_,u64>(2)?,"createdAt":r.get::<_,String>(3)?,"revision":r.get::<_,u64>(4)?}))).optional()?;
    let mut statement = connection.prepare("SELECT a.data, e.service_date, e.km FROM maintenance_actions a JOIN maintenance_events e ON e.id=a.event_id WHERE a.component_id=?1 AND e.service_date<=?2 ORDER BY e.service_date, e.km, e.id, a.id")?;
    let rows = statement.query_map(params![component_id, date.as_str()], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, u64>(2)?,
        ))
    })?;
    let mut actions = Vec::new();
    for row in rows {
        let (data, day, km) = row?;
        let action: MaintenanceAction = decode(&data)?;
        actions.push(parse(json!({"action":action,"serviceDate":day,"km":km}))?);
    }
    let mut statement = connection
        .prepare("SELECT data FROM baseline_declarations WHERE component_id=?1 ORDER BY id")?;
    let rows = statement.query_map([component_id], |r| r.get::<_, String>(0))?;
    let mut baselines = Vec::new();
    for row in rows {
        let baseline: BaselineDeclaration = decode(&row?)?;
        if baseline.date.as_ref().is_none_or(|d| d <= date) {
            baselines.push(baseline);
        }
    }
    let reference: Option<String> = connection
        .query_row(
            "SELECT data FROM user_references WHERE component_id=?1",
            [component_id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(ProjectionInput {
        as_of_date: date.clone(),
        component,
        definition,
        usage_profile,
        rule,
        source,
        latest_reading: reading.map(parse).transpose()?,
        actions,
        baselines,
        user_reference: reference.as_deref().map(decode).transpose()?,
    })
}

fn calculate(
    connection: &Connection,
    component: &str,
    date: &CivilDate,
) -> Result<Projection, StorageError> {
    let mut value = input(connection, component, date)?;
    if value.user_reference.is_some()
        && value
            .rule
            .as_ref()
            .is_some_and(|r| r.strategy == Strategy::Unknown)
    {
        value.rule = None;
        value.source = None;
    }
    if let Some(reading) = &value.latest_reading {
        value.baselines.retain(|baseline| {
            baseline.date.is_some() || baseline.km.is_none_or(|km| km <= reading.km)
        });
    }
    match project_maintenance(&value) {
        Ok(result) => Ok(result.projection),
        Err(_) => {
            let mut history = value.clone();
            if let Some(rule) = &mut history.rule {
                if rule.strategy == Strategy::OfficialInterval {
                    rule.strategy = Strategy::Inspection;
                }
                rule.interval_km = None;
                rule.interval_months = None;
            }
            history.source = None;
            history.user_reference = None;
            if let Ok(result) = project_maintenance(&history) {
                let mut projection = result.projection;
                projection.strategy = Strategy::Unknown;
                projection.schedule_state = ScheduleState::Unknown;
                projection.evidence_class = EvidenceClass::Unknown;
                projection.reference = None;
                return Ok(projection);
            }
            value.rule = None;
            value.source = None;
            value.user_reference = None;
            match project_maintenance(&value) {
                Ok(result) => Ok(result.projection),
                Err(_) => {
                    value.baselines.clear();
                    value.actions.clear();
                    project_maintenance(&value)
                        .map(|result| result.projection)
                        .map_err(|e| StorageError::Catalog(e.message))
                }
            }
        }
    }
}

type ProjectionConflicts =
    std::collections::HashMap<String, (Vec<ProjectionService>, Vec<BaselineDeclaration>)>;

pub(super) fn projection_conflicts(
    connection: &Connection,
    vehicle: &str,
) -> Result<ProjectionConflicts, StorageError> {
    let mut statement =
        connection.prepare("SELECT id FROM vehicle_components WHERE vehicle_id=?1 ORDER BY id")?;
    let ids = statement
        .query_map([vehicle], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    let date = CivilDate::parse("9999-01-01").map_err(|e| StorageError::Catalog(e.message))?;
    let mut conflicts = std::collections::HashMap::new();
    for component in ids {
        let mut value = input(connection, &component, &date)?;
        value.latest_reading = None;
        if let Some(rule) = &mut value.rule {
            rule.strategy = Strategy::Inspection;
            rule.interval_km = None;
            rule.interval_months = None;
        }
        value.source = None;
        value.user_reference = None;
        if project_maintenance(&value).is_err() {
            conflicts.insert(component, (value.actions, value.baselines));
        }
    }
    Ok(conflicts)
}

pub(super) fn validate_vehicle(
    connection: &Connection,
    vehicle: &str,
    prior: &ProjectionConflicts,
) -> Result<(), StorageError> {
    let mut statement =
        connection.prepare("SELECT id FROM vehicle_components WHERE vehicle_id=?1 ORDER BY id")?;
    let ids = statement
        .query_map([vehicle], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    let date = CivilDate::parse("9999-01-01").map_err(|e| StorageError::Catalog(e.message))?;
    for component in ids {
        let value = input(connection, &component, &date)?;
        for baseline in &value.baselines {
            baseline
                .validate()
                .map_err(|_| StorageError::InvalidAction)?;
            if baseline.date.is_none() {
                if let (Some(km), Some(reading)) = (baseline.km, &value.latest_reading) {
                    if km > reading.km {
                        return Err(StorageError::ChronologyConflict);
                    }
                }
            }
            if let (Some(day), Some(km)) = (&baseline.date, baseline.km) {
                let conflict: bool = connection.query_row(
                    "SELECT EXISTS(SELECT 1 FROM (SELECT reading_date AS date, km FROM odometer_readings WHERE vehicle_id=?1 UNION ALL SELECT service_date, km FROM maintenance_events WHERE vehicle_id=?1 UNION ALL SELECT rotation_date, km FROM tire_rotations WHERE vehicle_id=?1) WHERE (date < ?2 AND km > ?3) OR (date >= ?2 AND km < ?3))",
                    params![vehicle, day.as_str(), km.get()], |r| r.get(0),
                )?;
                if conflict {
                    return Err(StorageError::ChronologyConflict);
                }
            }
        }
    }
    for (component, conflict) in projection_conflicts(connection, vehicle)? {
        if prior.get(&component) != Some(&conflict) {
            return Err(StorageError::InvalidAction);
        }
    }
    Ok(())
}

pub(super) fn vehicle_projections(
    connection: &Connection,
    vehicle: &str,
    date: &CivilDate,
) -> Result<GetVehicleProjectionsResponse, StorageError> {
    let mut statement = connection
        .prepare("SELECT id FROM vehicle_components WHERE vehicle_id=?1 ORDER BY definition_id")?;
    let ids = statement
        .query_map([vehicle], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    let projections = ids
        .iter()
        .map(|id| calculate(connection, id, date))
        .collect::<Result<Vec<_>, _>>()?;
    let counts = ComponentCounts {
        total: projections.len() as u64,
        tracked: projections
            .iter()
            .filter(|p| p.tracking_state != TrackingState::Unknown)
            .count() as u64,
        due: projections
            .iter()
            .filter(|p| {
                matches!(
                    p.schedule_state,
                    ScheduleState::Due | ScheduleState::Overdue
                )
            })
            .count() as u64,
        unknown: projections
            .iter()
            .filter(|p| p.schedule_state == ScheduleState::Unknown)
            .count() as u64,
    };
    Ok(GetVehicleProjectionsResponse {
        projections,
        counts,
    })
}

impl Repository {
    pub fn component_projection(
        &self,
        component: &str,
        date: &CivilDate,
    ) -> Result<Projection, StorageError> {
        calculate(&self.connection, component, date)
    }

    pub fn vehicle_projections(
        &self,
        vehicle: &str,
        date: &CivilDate,
    ) -> Result<GetVehicleProjectionsResponse, StorageError> {
        let exists: bool = self.connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM vehicles WHERE id=?1)",
            [vehicle],
            |r| r.get(0),
        )?;
        if !exists {
            return Err(StorageError::NotFound);
        }
        vehicle_projections(&self.connection, vehicle, date)
    }

    pub fn declare_baseline(
        &mut self,
        request: &DeclareBaselineRequest,
    ) -> Result<BaselineDeclaration, StorageError> {
        let tx = self.connection.transaction()?;
        let vehicle: String = tx
            .query_row(
                "SELECT vehicle_id FROM vehicle_components WHERE id=?1",
                [&request.vehicle_component_id.0],
                |r| r.get(0),
            )
            .optional()?
            .ok_or(StorageError::NotFound)?;
        let prior = projection_conflicts(&tx, &vehicle)?;
        if request.purpose == BaselinePurpose::CoolantFullChange {
            let definition: String = tx.query_row(
                "SELECT definition_id FROM vehicle_components WHERE id=?1",
                [&request.vehicle_component_id.0],
                |row| row.get(0),
            )?;
            if definition != "synthetic-uno-coolant" {
                return Err(StorageError::InvalidAction);
            }
        }
        let baseline: BaselineDeclaration = parse(
            json!({"baselineId":id(&tx)?,"vehicleComponentId":request.vehicle_component_id,"purpose":request.purpose,"date":request.date,"km":request.km,"precision":request.precision,"origin":"USER_DECLARATION","createdAt":timestamp(&tx)?,"revision":0}),
        )?;
        baseline
            .validate()
            .map_err(|_| StorageError::InvalidAction)?;
        tx.execute(
            "INSERT INTO baseline_declarations VALUES (?1,?2,?3)",
            params![
                baseline.baseline_id.0,
                request.vehicle_component_id.0,
                serde_json::to_string(&baseline)
                    .map_err(|e| StorageError::Catalog(e.to_string()))?
            ],
        )?;
        validate_vehicle(&tx, &vehicle, &prior)?;
        tx.commit()?;
        Ok(baseline)
    }

    pub fn set_user_reference(
        &mut self,
        request: &SetUserReferenceRequest,
    ) -> Result<UserReference, StorageError> {
        let tx = self.connection.transaction()?;
        let date = CivilDate::parse("9999-01-01").map_err(|e| StorageError::Catalog(e.message))?;
        let existing = input(&tx, &request.vehicle_component_id.0, &date)?;
        if existing.rule.as_ref().is_some_and(|r| {
            !matches!(
                r.strategy,
                Strategy::TheoreticalLifespan | Strategy::Unknown
            )
        }) {
            return Err(StorageError::InvalidAction);
        }
        if existing.user_reference.is_some() {
            return Err(StorageError::InvalidAction);
        }
        let reference: UserReference = parse(
            json!({"referenceId":id(&tx)?,"vehicleComponentId":request.vehicle_component_id,"lifespanKm":request.lifespan_km,"createdAt":timestamp(&tx)?,"revision":0}),
        )?;
        tx.execute("INSERT INTO user_references VALUES (?1,?2,?3) ON CONFLICT(component_id) DO UPDATE SET id=excluded.id, data=excluded.data", params![reference.reference_id.0,request.vehicle_component_id.0,serde_json::to_string(&reference).map_err(|e| StorageError::Catalog(e.to_string()))?])?;
        tx.commit()?;
        Ok(reference)
    }

    pub fn clear_user_reference(&mut self, component: &str) -> Result<(), StorageError> {
        let exists: bool = self.connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM vehicle_components WHERE id=?1)",
            [component],
            |r| r.get(0),
        )?;
        if !exists {
            return Err(StorageError::NotFound);
        }
        self.connection.execute(
            "DELETE FROM user_references WHERE component_id=?1",
            [component],
        )?;
        Ok(())
    }
}

fn coolant_owner(
    connection: &Connection,
    vehicle: &str,
    component: &str,
) -> Result<(), StorageError> {
    let exists: bool = connection.query_row("SELECT EXISTS(SELECT 1 FROM vehicle_components WHERE id=?1 AND vehicle_id=?2 AND definition_id='synthetic-uno-coolant')", params![component, vehicle], |r| r.get(0))?;
    if !exists {
        return Err(StorageError::NotFound);
    }
    Ok(())
}

fn validate_coolant_reference(reference: &CoolantReference) -> Result<(), StorageError> {
    if reference.name.trim().is_empty()
        || (reference.interval_km.is_none() && reference.interval_months.is_none())
    {
        return Err(StorageError::InvalidAction);
    }
    Ok(())
}

fn validate_coolant_target(
    connection: &Connection,
    reference: &CoolantReference,
) -> Result<(), StorageError> {
    if reference
        .interval_months
        .is_some_and(|months| months.get() > 119_987)
    {
        return Err(StorageError::InvalidAction);
    }
    let date = CivilDate::parse("9999-12-31").map_err(|_| StorageError::InvalidAction)?;
    let history = input(connection, &reference.vehicle_component_id.0, &date)?;
    let projection = project_coolant(&CoolantProjectionInput {
        template_id: history.definition.template_id.clone(),
        template_version: history.definition.template_version,
        variant: "validation".into(),
        conditions: None,
        official_rule: None,
        comparisons: vec![reference.clone()],
        history,
    })
    .map_err(|_| StorageError::InvalidAction)?;
    if projection.comparisons[0].unrepresentable {
        return Err(StorageError::InvalidAction);
    }
    Ok(())
}

fn comparison_audit(
    connection: &Connection,
    vehicle: &str,
    id_value: &str,
    prior: Option<&StoredCoolantComparison>,
    next: Option<&StoredCoolantComparison>,
    reason: &str,
) -> Result<(), StorageError> {
    if reason.trim().is_empty() {
        return Err(StorageError::InvalidAction);
    }
    let before = prior.map(|v| v.revision).unwrap_or(0);
    let after = next.map(|v| v.revision).unwrap_or(before + 1);
    connection.execute(
        "INSERT INTO correction_audits VALUES (?1,?2,'COOLANT_COMPARISON',?3,?4,?5,?6,?7,?8,?9)",
        params![
            id(connection)?,
            vehicle,
            id_value,
            before,
            after,
            serde_json::to_string(&prior).map_err(|e| StorageError::Catalog(e.to_string()))?,
            serde_json::to_string(&next).map_err(|e| StorageError::Catalog(e.to_string()))?,
            reason,
            timestamp(connection)?
        ],
    )?;
    Ok(())
}

impl Repository {
    pub fn coolant_comparisons(
        &self,
        vehicle: &str,
        component: &str,
    ) -> Result<Vec<StoredCoolantComparison>, StorageError> {
        coolant_owner(&self.connection, vehicle, component)?;
        let mut statement = self
            .connection
            .prepare("SELECT data FROM coolant_comparisons WHERE component_id=?1 ORDER BY id")?;
        let rows = statement.query_map([component], |row| row.get::<_, String>(0))?;
        rows.map(|row| decode(&row?)).collect()
    }

    pub fn create_coolant_comparison(
        &mut self,
        vehicle: &str,
        reference: CoolantReference,
        reason: &str,
    ) -> Result<StoredCoolantComparison, StorageError> {
        validate_coolant_reference(&reference)?;
        let tx = self.connection.transaction()?;
        coolant_owner(&tx, vehicle, &reference.vehicle_component_id.0)?;
        validate_coolant_target(&tx, &reference)?;
        let value = StoredCoolantComparison {
            id: id(&tx)?,
            reference,
            revision: 0,
        };
        tx.execute(
            "INSERT INTO coolant_comparisons VALUES (?1,?2,?3)",
            params![
                value.id,
                value.reference.vehicle_component_id.0,
                serde_json::to_string(&value).map_err(|e| StorageError::Catalog(e.to_string()))?
            ],
        )?;
        comparison_audit(&tx, vehicle, &value.id, None, Some(&value), reason)?;
        tx.commit()?;
        Ok(value)
    }

    pub fn update_coolant_comparison(
        &mut self,
        vehicle: &str,
        component: &str,
        comparison_id: &str,
        revision: u64,
        reference: CoolantReference,
        reason: &str,
    ) -> Result<StoredCoolantComparison, StorageError> {
        validate_coolant_reference(&reference)?;
        if reference.vehicle_component_id.0 != component {
            return Err(StorageError::InvalidAction);
        }
        let tx = self.connection.transaction()?;
        coolant_owner(&tx, vehicle, component)?;
        validate_coolant_target(&tx, &reference)?;
        let data: String = tx
            .query_row(
                "SELECT data FROM coolant_comparisons WHERE id=?1 AND component_id=?2",
                params![comparison_id, component],
                |r| r.get(0),
            )
            .optional()?
            .ok_or(StorageError::NotFound)?;
        let prior: StoredCoolantComparison = decode(&data)?;
        if prior.revision != revision {
            return Err(StorageError::RevisionConflict);
        }
        let value = StoredCoolantComparison {
            id: prior.id.clone(),
            reference,
            revision: revision.checked_add(1).ok_or(StorageError::InvalidAction)?,
        };
        tx.execute(
            "UPDATE coolant_comparisons SET data=?1 WHERE id=?2",
            params![
                serde_json::to_string(&value).map_err(|e| StorageError::Catalog(e.to_string()))?,
                comparison_id
            ],
        )?;
        comparison_audit(
            &tx,
            vehicle,
            comparison_id,
            Some(&prior),
            Some(&value),
            reason,
        )?;
        tx.commit()?;
        Ok(value)
    }

    pub fn remove_coolant_comparison(
        &mut self,
        vehicle: &str,
        component: &str,
        comparison_id: &str,
        revision: u64,
        reason: &str,
    ) -> Result<(), StorageError> {
        let tx = self.connection.transaction()?;
        coolant_owner(&tx, vehicle, component)?;
        let data: String = tx
            .query_row(
                "SELECT data FROM coolant_comparisons WHERE id=?1 AND component_id=?2",
                params![comparison_id, component],
                |r| r.get(0),
            )
            .optional()?
            .ok_or(StorageError::NotFound)?;
        let prior: StoredCoolantComparison = decode(&data)?;
        if prior.revision != revision {
            return Err(StorageError::RevisionConflict);
        }
        tx.execute(
            "DELETE FROM coolant_comparisons WHERE id=?1",
            [comparison_id],
        )?;
        comparison_audit(&tx, vehicle, comparison_id, Some(&prior), None, reason)?;
        tx.commit()?;
        Ok(())
    }

    pub fn coolant_projection(
        &self,
        vehicle: &str,
        component: &str,
        date: &CivilDate,
    ) -> Result<CoolantProjection, StorageError> {
        let comparisons = self
            .coolant_comparisons(vehicle, component)?
            .into_iter()
            .map(|v| v.reference)
            .collect();
        let history = input(&self.connection, component, date)?;
        let template_id = history.definition.template_id.clone();
        let template_version = history.definition.template_version;
        let variant: String = self.connection.query_row("SELECT json_extract(t.data,'$.template.variant') FROM vehicle_components c JOIN vehicles v ON v.id=c.vehicle_id JOIN catalog_templates t ON t.snapshot_id=c.snapshot_id AND t.external_id=v.template_id WHERE c.id=?1", [component], |r| r.get(0))?;
        let official_rule =
            history
                .rule
                .as_ref()
                .zip(history.source.as_ref())
                .and_then(|(rule, source)| {
                    rule.coolant_evidence.as_ref().map(|evidence| CoolantRule {
                        rule: rule.clone(),
                        source: source.clone(),
                        template_id: evidence.template_id.clone(),
                        template_version: evidence.template_version,
                        variant: evidence.variant.clone(),
                        conditions: rule.conditions.clone(),
                        fill: evidence.fill.clone(),
                        compatible_additions: evidence.compatible_additions.clone(),
                    })
                });
        project_coolant(&CoolantProjectionInput {
            history,
            template_id,
            template_version,
            variant,
            conditions: None,
            official_rule,
            comparisons,
        })
        .map_err(|e| StorageError::Catalog(e.message))
    }
}
