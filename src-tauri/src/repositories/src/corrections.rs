use super::{
    garage::{id, timestamp},
    Repository, StorageError,
};
use gear_life_domain::{
    CorrectRecordRequest, CorrectRecordResponse, EntityType, ReplacementValues,
};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CorrectionRecords {
    pub readings: Vec<gear_life_domain::OdometerReading>,
    pub audits: Vec<gear_life_domain::CorrectionAudit>,
    pub actions: Vec<EditableAction>,
    pub baselines: Vec<gear_life_domain::BaselineDeclaration>,
    pub user_references: Vec<gear_life_domain::UserReference>,
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditableAction {
    pub action: gear_life_domain::MaintenanceAction,
    pub revision: u64,
}

struct StoredRecord {
    kind: &'static str,
    vehicle: String,
    revision: u64,
    data: Value,
}

fn decode_json<T: serde::de::DeserializeOwned>(data: &str) -> Result<T, StorageError> {
    serde_json::from_str(data).map_err(|error| StorageError::Catalog(error.to_string()))
}

fn read_record(
    connection: &rusqlite::Connection,
    request: &CorrectRecordRequest,
) -> Result<StoredRecord, StorageError> {
    let (kind, vehicle, revision, data) = match (&request.entity_type, &request.replacement_values)
    {
        (EntityType::OdometerReading, ReplacementValues::OdometerReading(_)) => {
            let (vehicle, revision, data) = connection.query_row(
                "SELECT vehicle_id, revision, json_object('readingDate',reading_date,'km',km) FROM odometer_readings WHERE id=?1",
                [&request.entity_id], |row| Ok((row.get(0)?, row.get(1)?, row.get::<_, String>(2)?)),
            ).optional()?.ok_or(StorageError::NotFound)?;
            ("ODOMETER_READING", vehicle, revision, decode_json(&data)?)
        }
        (EntityType::MaintenanceEvent, ReplacementValues::MaintenanceEvent(_)) => {
            let (vehicle, data): (String, String) = connection
                .query_row(
                    "SELECT vehicle_id, data FROM maintenance_events WHERE id=?1",
                    [&request.entity_id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()?
                .ok_or(StorageError::NotFound)?;
            let data: Value = decode_json(&data)?;
            let revision = data["revision"]
                .as_u64()
                .ok_or(StorageError::InvalidAction)?;
            ("MAINTENANCE_EVENT", vehicle, revision, data)
        }
        (EntityType::MaintenanceAction, ReplacementValues::MaintenanceAction(_)) => {
            let (vehicle, revision, data): (String, u64, String) = connection.query_row(
                "SELECT e.vehicle_id, a.revision, a.data FROM maintenance_actions a JOIN maintenance_events e ON e.id=a.event_id WHERE a.id=?1",
                [&request.entity_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            ).optional()?.ok_or(StorageError::NotFound)?;
            ("MAINTENANCE_ACTION", vehicle, revision, decode_json(&data)?)
        }
        (EntityType::BaselineDeclaration, ReplacementValues::BaselineDeclaration(_))
        | (EntityType::UserReference, ReplacementValues::UserReference(_)) => {
            let table = if request.entity_type == EntityType::BaselineDeclaration {
                "baseline_declarations"
            } else {
                "user_references"
            };
            let sql = format!("SELECT c.vehicle_id, d.data FROM {table} d JOIN vehicle_components c ON c.id=d.component_id WHERE d.id=?1");
            let (vehicle, data): (String, String) = connection
                .query_row(&sql, [&request.entity_id], |row| {
                    Ok((row.get(0)?, row.get(1)?))
                })
                .optional()?
                .ok_or(StorageError::NotFound)?;
            let data: Value = decode_json(&data)?;
            let revision = data["revision"]
                .as_u64()
                .ok_or(StorageError::InvalidAction)?;
            let kind = if request.entity_type == EntityType::BaselineDeclaration {
                "BASELINE_DECLARATION"
            } else {
                "USER_REFERENCE"
            };
            (kind, vehicle, revision, data)
        }
        _ => return Err(StorageError::InvalidAction),
    };
    Ok(StoredRecord {
        kind,
        vehicle,
        revision,
        data,
    })
}

fn audit_values(kind: &str, data: &Value) -> Value {
    match kind {
        "ODOMETER_READING" => data.clone(),
        "MAINTENANCE_EVENT" => {
            json!({"serviceDate":data["serviceDate"],"km":data["km"],"costCents":data["costCents"],"notes":data["notes"],"evidenceReference":data["evidenceReference"]})
        }
        "BASELINE_DECLARATION" => {
            json!({"purpose":data["purpose"],"date":data["date"],"km":data["km"],"precision":data["precision"],"origin":data["origin"]})
        }
        "USER_REFERENCE" => json!({"lifespanKm":data["lifespanKm"]}),
        _ => {
            json!({"vehicleComponentId":data["vehicleComponentId"],"type":data["type"],"findings":data["findings"],"measurement":data["measurement"],"baselinePrecision":data["baselinePrecision"],"ruleId":data["ruleId"],"ruleVersion":data["ruleVersion"],"fluidDetails":data["fluidDetails"]})
        }
    }
}

fn resolve_rule(
    connection: &rusqlite::Connection,
    vehicle: &str,
    value: &gear_life_domain::MaintenanceActionReplacement,
) -> Result<(i64, Option<gear_life_domain::ReferenceRule>), StorageError> {
    let component: Option<(i64, String, String)> = connection.query_row(
        "SELECT c.snapshot_id, c.definition_id, v.usage_profile FROM vehicle_components c JOIN vehicles v ON v.id=c.vehicle_id WHERE c.id=?1 AND c.vehicle_id=?2",
        params![value.vehicle_component_id.0, vehicle], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    ).optional()?;
    let (snapshot, definition, profile) = component.ok_or(StorageError::InvalidAction)?;
    if value.fluid_details.is_some() && definition != "synthetic-uno-coolant" {
        return Err(StorageError::InvalidAction);
    }
    let data: Option<String> = connection.query_row(
        "SELECT data FROM catalog_rules WHERE snapshot_id=?1 AND component_id=?2 AND json_extract(data, '$.usageProfile')=?3",
        params![snapshot, definition, profile], |row| row.get(0),
    ).optional()?;
    let rule: Option<gear_life_domain::ReferenceRule> =
        data.as_deref().map(decode_json).transpose()?;
    match (&value.rule_id, value.rule_version, &rule) {
        (None, None, _) => {}
        (Some(id), Some(version), Some(rule)) if *id == rule.rule_id && version == rule.version => {
        }
        _ => return Err(StorageError::InvalidAction),
    }
    Ok((snapshot, rule))
}

fn update_event(
    connection: &rusqlite::Connection,
    entity_id: &str,
    value: &gear_life_domain::MaintenanceEventReplacement,
    data: &mut Value,
    revision: u64,
) -> Result<(), StorageError> {
    data["revision"] = json!(revision);
    connection.execute(
        "UPDATE maintenance_events SET service_date=?1, km=?2, cost_cents=?3, data=?4 WHERE id=?5",
        params![
            value.service_date.as_str(),
            value.km.get(),
            value.cost_cents.map(|cost| cost.get()),
            data.to_string(),
            entity_id
        ],
    )?;
    Ok(())
}

fn update_action(
    connection: &rusqlite::Connection,
    entity_id: &str,
    vehicle: &str,
    value: &gear_life_domain::MaintenanceActionReplacement,
    data: &mut Value,
    replacement: &mut Value,
    revision: u64,
) -> Result<(), StorageError> {
    let mut effective = value.clone();
    effective.fluid_details =
        serde_json::from_value(data.get("fluidDetails").cloned().unwrap_or(Value::Null))
            .map_err(|_| StorageError::InvalidAction)?;
    let input = gear_life_domain::MaintenanceActionInput {
        vehicle_component_id: effective.vehicle_component_id.clone(),
        r#type: effective.r#type,
        findings: effective.findings.clone(),
        measurement: None,
        fluid_details: effective.fluid_details.as_deref().cloned(),
        baseline_precision: Some(effective.baseline_precision),
        rule_id: effective.rule_id.clone(),
        rule_version: effective.rule_version,
    };
    input
        .validate_fluid()
        .map_err(|_| StorageError::InvalidAction)?;
    let (snapshot, rule) = resolve_rule(connection, vehicle, &effective)?;
    if effective.fluid_details.is_some() {
        replacement["fluidDetails"] = data["fluidDetails"].clone();
    }
    let measurement: Option<gear_life_domain::Measurement> =
        serde_json::from_value(data["measurement"].clone())
            .map_err(|_| StorageError::InvalidAction)?;
    if let Some(measurement) = &measurement {
        measurement
            .validate(value.r#type)
            .map_err(|_| StorageError::InvalidAction)?;
    }
    replacement["measurement"] = data["measurement"].clone();
    replacement["ruleId"] = json!(rule.as_ref().map(|rule| &rule.rule_id));
    replacement["ruleVersion"] = json!(rule.as_ref().map(|rule| rule.version));
    data["ruleId"] = replacement["ruleId"].clone();
    data["ruleVersion"] = replacement["ruleVersion"].clone();
    let action_type = serde_json::to_value(value.r#type)
        .map_err(|error| StorageError::Catalog(error.to_string()))?;
    connection.execute(
        "UPDATE maintenance_actions SET component_id=?1, action_type=?2, snapshot_id=?3, rule_id=?4, data=?5, revision=?6 WHERE id=?7",
        params![value.vehicle_component_id.0, action_type.as_str(), rule.as_ref().map(|_| snapshot), rule.as_ref().map(|rule| &rule.rule_id.0), data.to_string(), revision, entity_id],
    )?;
    Ok(())
}

impl Repository {
    pub fn correct_record(
        &mut self,
        request: &CorrectRecordRequest,
    ) -> Result<CorrectRecordResponse, StorageError> {
        if request.reason.trim().is_empty() || request.entity_id.trim().is_empty() {
            return Err(StorageError::InvalidAction);
        }
        let tx = self.connection.transaction()?;
        let StoredRecord {
            kind,
            vehicle,
            revision,
            data: mut prior,
        } = read_record(&tx, request)?;
        let conflicts = super::projection::projection_conflicts(&tx, &vehicle)?;
        if revision != request.expected_revision.get() {
            return Err(StorageError::RevisionConflict);
        }
        let next = revision
            .checked_add(1)
            .filter(|n| *n <= gear_life_domain::MAX_SAFE_INTEGER)
            .ok_or(StorageError::InvalidAction)?;
        let mut replacement = serde_json::to_value(&request.replacement_values)
            .map_err(|e| StorageError::Catalog(e.to_string()))?;
        let prior_values = audit_values(kind, &prior);
        for (key, value) in replacement.as_object().ok_or(StorageError::InvalidAction)? {
            prior[key] = value.clone();
        }
        match &request.replacement_values {
            ReplacementValues::OdometerReading(value) => {
                tx.execute(
                    "UPDATE odometer_readings SET reading_date=?1, km=?2, revision=?3 WHERE id=?4",
                    params![
                        value.reading_date.as_str(),
                        value.km.get(),
                        next,
                        request.entity_id
                    ],
                )?;
            }
            ReplacementValues::MaintenanceEvent(value) => {
                update_event(&tx, &request.entity_id, value, &mut prior, next)?;
            }
            ReplacementValues::MaintenanceAction(value) => {
                update_action(
                    &tx,
                    &request.entity_id,
                    &vehicle,
                    value,
                    &mut prior,
                    &mut replacement,
                    next,
                )?;
            }
            ReplacementValues::BaselineDeclaration(value) => {
                if value.origin != gear_life_domain::BaselineOrigin::UserDeclaration {
                    return Err(StorageError::InvalidAction);
                }
                prior["revision"] = json!(next);
                let baseline: gear_life_domain::BaselineDeclaration =
                    serde_json::from_value(prior.clone())
                        .map_err(|_| StorageError::InvalidAction)?;
                if baseline.purpose == gear_life_domain::BaselinePurpose::CoolantFullChange {
                    let definition: String = tx.query_row(
                        "SELECT definition_id FROM vehicle_components WHERE id=?1",
                        [&baseline.vehicle_component_id.0],
                        |row| row.get(0),
                    )?;
                    if definition != "synthetic-uno-coolant" {
                        return Err(StorageError::InvalidAction);
                    }
                }
                baseline
                    .validate()
                    .map_err(|_| StorageError::InvalidAction)?;
                tx.execute(
                    "UPDATE baseline_declarations SET data=?1 WHERE id=?2",
                    params![prior.to_string(), request.entity_id],
                )?;
            }
            ReplacementValues::UserReference(_) => {
                prior["revision"] = json!(next);
                tx.execute(
                    "UPDATE user_references SET data=?1 WHERE id=?2",
                    params![prior.to_string(), request.entity_id],
                )?;
            }
            _ => return Err(StorageError::InvalidAction),
        }
        if matches!(
            request.replacement_values,
            ReplacementValues::MaintenanceEvent(_) | ReplacementValues::MaintenanceAction(_)
        ) {
            let sql = "SELECT EXISTS(SELECT 1 FROM maintenance_events e JOIN maintenance_actions a ON a.event_id=e.id JOIN tire_rotations t ON t.vehicle_id=e.vehicle_id AND t.rotation_date=e.service_date AND t.km=e.km JOIN tire_rotation_positions p ON p.rotation_id=t.id AND p.before_component_id=a.component_id AND p.before_component_id<>p.after_component_id WHERE e.vehicle_id=?1 AND (e.id=?2 OR a.id=?2))";
            let conflict: bool =
                tx.query_row(sql, params![vehicle, request.entity_id], |row| row.get(0))?;
            if conflict {
                return Err(StorageError::ChronologyConflict);
            }
        }
        let conflict: bool = tx.query_row("WITH observations AS (SELECT reading_date AS date, km FROM odometer_readings WHERE vehicle_id=?1 UNION ALL SELECT service_date, km FROM maintenance_events WHERE vehicle_id=?1 UNION ALL SELECT rotation_date, km FROM tire_rotations WHERE vehicle_id=?1) SELECT EXISTS(SELECT 1 FROM observations a JOIN observations b ON a.date < b.date WHERE a.km > b.km)", [&vehicle], |r| r.get(0))?;
        if conflict {
            return Err(StorageError::ChronologyConflict);
        }
        super::projection::validate_vehicle(&tx, &vehicle, &conflicts)?;
        let audit_id = id(&tx)?;
        let now = timestamp(&tx)?;
        tx.execute(
            "INSERT INTO correction_audits VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
            params![
                audit_id,
                vehicle,
                kind,
                request.entity_id,
                revision,
                next,
                prior_values.to_string(),
                replacement.to_string(),
                request.reason.trim(),
                now
            ],
        )?;
        tx.commit()?;
        serde_json::from_value(
            json!({"revision":next,"auditId":audit_id,"affectedEntityIds":[request.entity_id]}),
        )
        .map_err(|e| StorageError::Catalog(e.to_string()))
    }

    pub fn correction_records(&self, vehicle: &str) -> Result<CorrectionRecords, StorageError> {
        self.get_vehicle(vehicle)?;
        let mut statement = self.connection.prepare("SELECT id, reading_date, km, created_at, revision FROM odometer_readings WHERE vehicle_id=?1 ORDER BY reading_date DESC, km DESC, created_at DESC, id DESC")?;
        let readings = statement.query_map([vehicle], |r| Ok(json!({"readingId":r.get::<_,String>(0)?,"vehicleId":vehicle,"readingDate":r.get::<_,String>(1)?,"km":r.get::<_,u64>(2)?,"createdAt":r.get::<_,String>(3)?,"revision":r.get::<_,u64>(4)?})))?.collect::<Result<Vec<_>,_>>()?;
        let audits = read_audits(&self.connection, vehicle)?;
        let actions = read_actions(&self.connection, vehicle)?;
        let mut statement = self.connection.prepare("SELECT d.data FROM baseline_declarations d JOIN vehicle_components c ON c.id=d.component_id WHERE c.vehicle_id=?1 ORDER BY d.rowid")?;
        let rows = statement.query_map([vehicle], |row| row.get::<_, String>(0))?;
        let baselines = rows
            .map(|row| decode_json::<gear_life_domain::BaselineDeclaration>(&row?))
            .collect::<Result<Vec<_>, _>>()?;
        let mut statement = self.connection.prepare("SELECT r.data FROM user_references r JOIN vehicle_components c ON c.id=r.component_id WHERE c.vehicle_id=?1 ORDER BY r.rowid")?;
        let rows = statement.query_map([vehicle], |row| row.get::<_, String>(0))?;
        let user_references = rows
            .map(|row| decode_json::<gear_life_domain::UserReference>(&row?))
            .collect::<Result<Vec<_>, _>>()?;
        serde_json::from_value(json!({"readings": readings, "audits": audits, "actions": actions, "baselines": baselines, "userReferences": user_references}))
            .map_err(|error| StorageError::Catalog(error.to_string()))
    }
}

fn read_actions(
    connection: &rusqlite::Connection,
    vehicle: &str,
) -> Result<Vec<EditableAction>, StorageError> {
    let mut statement = connection.prepare("SELECT a.data, a.revision FROM maintenance_actions a JOIN maintenance_events e ON e.id=a.event_id WHERE e.vehicle_id=?1 ORDER BY a.rowid")?;
    let rows = statement.query_map([vehicle], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, u64>(1)?))
    })?;
    rows.map(|row| {
        let (data, revision) = row?;
        Ok(EditableAction {
            action: decode_json(&data)?,
            revision,
        })
    })
    .collect()
}

fn read_audits(
    connection: &rusqlite::Connection,
    vehicle: &str,
) -> Result<Vec<gear_life_domain::CorrectionAudit>, StorageError> {
    let mut statement = connection.prepare("SELECT id, entity_type, entity_id, prior_revision, new_revision, prior_values, new_values, reason, corrected_at FROM correction_audits WHERE vehicle_id=?1 ORDER BY corrected_at DESC, rowid DESC")?;
    let rows = statement.query_map([vehicle], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, u64>(3)?,
            row.get::<_, u64>(4)?,
            row.get::<_, String>(5)?,
            row.get::<_, String>(6)?,
            row.get::<_, String>(7)?,
            row.get::<_, String>(8)?,
        ))
    })?;
    rows.map(|row| {
        let (id, kind, entity, old, new, before, after, reason, at) = row?;
        if kind == "COOLANT_COMPARISON" {
            decode_json::<Option<gear_life_domain::StoredCoolantComparison>>(&before)?;
            decode_json::<Option<gear_life_domain::StoredCoolantComparison>>(&after)?;
        }
        let value = json!({"auditId": id, "entityType": kind, "entityId": entity, "priorRevision": old, "newRevision": new, "priorValues": decode_json::<Value>(&before)?, "newValues": decode_json::<Value>(&after)?, "reason": reason, "correctedAt": at});
        serde_json::from_value(value).map_err(|error| StorageError::Catalog(error.to_string()))
    }).collect()
}
