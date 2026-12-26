use super::{
    garage::{id, parse, timestamp},
    Repository, StorageError,
};
use gear_life_domain::*;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub(super) fn validate_chronology(
    connection: &Connection,
    vehicle: &str,
    date: &str,
    km: u64,
) -> Result<(), StorageError> {
    let mut statement = connection.prepare("SELECT date, km FROM (SELECT reading_date AS date, km FROM odometer_readings WHERE vehicle_id=?1 UNION ALL SELECT service_date, km FROM maintenance_events WHERE vehicle_id=?1 UNION ALL SELECT rotation_date, km FROM tire_rotations WHERE vehicle_id=?1)")?;
    let observations = statement.query_map([vehicle], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, u64>(1)?))
    })?;
    for observation in observations {
        let (observed_date, observed_km) = observation?;
        if (observed_date.as_str() <= date && km < observed_km)
            || (observed_date.as_str() > date && km > observed_km)
        {
            return Err(StorageError::ChronologyConflict);
        }
    }
    Ok(())
}

pub(super) fn reject_rotation_service_tie(
    connection: &Connection,
    vehicle: &str,
    date: &str,
    km: u64,
    component: &str,
    rotation: bool,
) -> Result<(), StorageError> {
    let sql = if rotation {
        "SELECT EXISTS(SELECT 1 FROM maintenance_events e JOIN maintenance_actions a ON a.event_id=e.id WHERE e.vehicle_id=?1 AND e.service_date=?2 AND e.km=?3 AND a.component_id=?4)"
    } else {
        "SELECT EXISTS(SELECT 1 FROM tire_rotations t JOIN tire_rotation_positions p ON p.rotation_id=t.id WHERE t.vehicle_id=?1 AND t.rotation_date=?2 AND t.km=?3 AND p.before_component_id=?4 AND p.before_component_id<>p.after_component_id)"
    };
    let conflict: bool =
        connection.query_row(sql, params![vehicle, date, km, component], |row| row.get(0))?;
    if conflict {
        return Err(StorageError::ChronologyConflict);
    }
    Ok(())
}

fn action_values(
    connection: &Connection,
    event_id: &str,
) -> Result<Vec<MaintenanceAction>, StorageError> {
    let mut statement = connection
        .prepare("SELECT data FROM maintenance_actions WHERE event_id=?1 ORDER BY rowid")?;
    let rows = statement.query_map([event_id], |row| row.get::<_, String>(0))?;
    rows.map(|row| {
        let value: Value =
            serde_json::from_str(&row?).map_err(|e| StorageError::Catalog(e.to_string()))?;
        parse(value)
    })
    .collect()
}

impl Repository {
    pub fn record_maintenance(
        &mut self,
        request: &RecordMaintenanceRequest,
    ) -> Result<RecordMaintenanceResponse, StorageError> {
        let transaction = self.connection.transaction()?;
        let prior = super::projection::projection_conflicts(&transaction, &request.vehicle_id.0)?;
        let exists: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM vehicles WHERE id=?1)",
            [&request.vehicle_id.0],
            |row| row.get(0),
        )?;
        if !exists {
            return Err(StorageError::NotFound);
        }
        if request.actions.is_empty() {
            return Err(StorageError::InvalidAction);
        }
        validate_chronology(
            &transaction,
            &request.vehicle_id.0,
            request.service_date.as_str(),
            request.kilometres.get(),
        )?;
        for action in &request.actions {
            reject_rotation_service_tie(
                &transaction,
                &request.vehicle_id.0,
                request.service_date.as_str(),
                request.kilometres.get(),
                &action.vehicle_component_id.0,
                false,
            )?;
        }
        let event_id = id(&transaction)?;
        let now = timestamp(&transaction)?;
        let event: MaintenanceEvent = parse(
            json!({"eventId":event_id,"vehicleId":request.vehicle_id,"serviceDate":request.service_date,"km":request.kilometres,"costCents":request.cost_cents,"notes":request.notes,"evidenceReference":request.evidence_reference,"createdAt":now,"revision":0}),
        )?;
        transaction.execute(
            "INSERT INTO maintenance_events VALUES (?1,?2,?3,?4,?5,?6)",
            params![
                event_id,
                request.vehicle_id.0,
                request.service_date.as_str(),
                request.kilometres.get(),
                request.cost_cents.map(|c| c.get()),
                serde_json::to_string(&event).map_err(|e| StorageError::Catalog(e.to_string()))?
            ],
        )?;
        let mut actions = Vec::new();
        let mut affected = Vec::new();
        for input in &request.actions {
            input
                .validate_fluid()
                .map_err(|_| StorageError::InvalidAction)?;
            if let Some(measurement) = &input.measurement {
                measurement
                    .validate(input.r#type)
                    .map_err(|_| StorageError::InvalidAction)?;
            }
            let component: Option<(i64, String, String)> = transaction.query_row("SELECT v.snapshot_id, c.definition_id, v.usage_profile FROM vehicle_components c JOIN vehicles v ON v.id=c.vehicle_id AND v.snapshot_id=c.snapshot_id WHERE c.id=?1 AND v.id=?2", params![input.vehicle_component_id.0, request.vehicle_id.0], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?))).optional()?;
            let (snapshot, definition, profile) = component.ok_or(StorageError::InvalidAction)?;
            if input.fluid_details.is_some() && definition != "synthetic-uno-coolant" {
                return Err(StorageError::InvalidAction);
            }
            let data: Option<String> = transaction.query_row("SELECT data FROM catalog_rules WHERE snapshot_id=?1 AND component_id=?2 AND json_extract(data, '$.usageProfile')=?3", params![snapshot, definition, profile], |row| row.get(0)).optional()?;
            let rule: Option<ReferenceRule> = data
                .map(|data| {
                    let value = serde_json::from_str(&data)
                        .map_err(|e| StorageError::Catalog(e.to_string()))?;
                    parse(value)
                })
                .transpose()?;
            match (&input.rule_id, input.rule_version, &rule) {
                (None, None, _) => {}
                (Some(id), Some(version), Some(rule))
                    if *id == rule.rule_id && version == rule.version => {}
                _ => return Err(StorageError::InvalidAction),
            }
            let action_id = id(&transaction)?;
            let action: MaintenanceAction = parse(
                json!({"actionId":action_id,"eventId":event_id,"vehicleComponentId":input.vehicle_component_id,"type":input.r#type,"findings":input.findings,"measurement":input.measurement,"baselinePrecision":input.baseline_precision.unwrap_or(BaselinePrecision::Unknown),"ruleId":rule.as_ref().map(|r| &r.rule_id),"ruleVersion":rule.as_ref().map(|r| r.version),"fluidDetails":input.fluid_details}),
            )?;
            let action_type = serde_json::to_value(input.r#type)
                .map_err(|e| StorageError::Catalog(e.to_string()))?;
            transaction.execute(
                "INSERT INTO maintenance_actions (id,event_id,component_id,action_type,snapshot_id,rule_id,data) VALUES (?1,?2,?3,?4,?5,?6,?7)",
                params![
                    action_id,
                    event_id,
                    input.vehicle_component_id.0,
                    action_type.as_str(),
                    rule.as_ref().map(|_| snapshot),
                    rule.as_ref().map(|r| &r.rule_id.0),
                    serde_json::to_string(&action)
                        .map_err(|e| StorageError::Catalog(e.to_string()))?
                ],
            )?;
            if !affected.contains(&input.vehicle_component_id) {
                affected.push(input.vehicle_component_id.clone());
            }
            actions.push(action);
        }
        super::projection::validate_vehicle(&transaction, &request.vehicle_id.0, &prior)?;
        transaction.commit()?;
        Ok(RecordMaintenanceResponse {
            event,
            actions,
            affected_component_ids: affected,
        })
    }

    pub fn list_maintenance_history(
        &self,
        request: &ListMaintenanceHistoryRequest,
    ) -> Result<ListMaintenanceHistoryResponse, StorageError> {
        self.get_vehicle(&request.vehicle_id.0)?;
        let action_type = request.action_type.map(|a| {
            serde_json::to_value(a)
                .unwrap()
                .as_str()
                .unwrap()
                .to_owned()
        });
        let mut statement = self.connection.prepare("SELECT e.data FROM maintenance_events e WHERE e.vehicle_id=?1 AND (?2 IS NULL OR e.service_date>=?2) AND (?3 IS NULL OR e.service_date<=?3) AND EXISTS (SELECT 1 FROM maintenance_actions a WHERE a.event_id=e.id AND (?4 IS NULL OR a.component_id=?4) AND (?5 IS NULL OR a.action_type=?5)) ORDER BY e.service_date DESC, e.km DESC, e.rowid DESC")?;
        let rows = statement.query_map(
            params![
                request.vehicle_id.0,
                request.from_date.as_ref().map(|d| d.as_str()),
                request.to_date.as_ref().map(|d| d.as_str()),
                request.component_id.as_ref().map(|id| &id.0),
                action_type
            ],
            |row| row.get::<_, String>(0),
        )?;
        let mut entries = Vec::new();
        let mut count = 0u64;
        let mut cost = 0u64;
        let mut with_cost = 0u64;
        let (offset, limit) = request
            .pagination
            .as_ref()
            .map(|p| (p.offset as u64, p.limit as u64))
            .unwrap_or((0, u64::MAX));
        for row in rows {
            let event: MaintenanceEvent = parse(
                serde_json::from_str(&row?).map_err(|e| StorageError::Catalog(e.to_string()))?,
            )?;
            if let Some(value) = event.cost_cents {
                cost = cost
                    .checked_add(value.get())
                    .filter(|v| *v <= MAX_SAFE_INTEGER)
                    .ok_or_else(|| {
                        StorageError::Catalog("history total exceeds supported range".into())
                    })?;
                with_cost += 1;
            }
            if count >= offset && count - offset < limit {
                let actions = action_values(&self.connection, &event.event_id.0)?;
                entries.push(HistoryEntry { event, actions });
            }
            count += 1;
        }
        Ok(ListMaintenanceHistoryResponse {
            entries,
            totals: HistoryTotals {
                event_count: count,
                cost_cents: BrlCents::new(cost)
                    .map_err(|e| StorageError::Catalog(e.to_string()))?,
                events_with_cost: with_cost,
            },
        })
    }
}
