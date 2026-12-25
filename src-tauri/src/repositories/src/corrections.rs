use super::{garage::{id, timestamp}, Repository, StorageError};
use gear_life_domain::{CorrectRecordRequest, CorrectRecordResponse, EntityType, ReplacementValues};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CorrectionRecords {
    pub readings: Vec<gear_life_domain::OdometerReading>,
    pub audits: Vec<gear_life_domain::CorrectionAudit>,
    pub action_revisions: std::collections::HashMap<String, u64>,
}

impl Repository {
    pub fn correct_record(&mut self, request: &CorrectRecordRequest) -> Result<CorrectRecordResponse, StorageError> {
        if request.reason.trim().is_empty() || request.entity_id.trim().is_empty() {
            return Err(StorageError::InvalidAction);
        }
        let tx = self.connection.transaction()?;
        let (kind, vehicle, revision, mut prior): (&str, String, u64, Value) = match (&request.entity_type, &request.replacement_values) {
            (EntityType::OdometerReading, ReplacementValues::OdometerReading(_)) => {
                let row = tx.query_row("SELECT vehicle_id, revision, json_object('readingDate',reading_date,'km',km) FROM odometer_readings WHERE id=?1", [&request.entity_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, u64>(1)?, r.get::<_, String>(2)?))).optional()?.ok_or(StorageError::NotFound)?;
                ("ODOMETER_READING", row.0, row.1, serde_json::from_str(&row.2).map_err(|e| StorageError::Catalog(e.to_string()))?)
            }
            (EntityType::MaintenanceEvent, ReplacementValues::MaintenanceEvent(_)) => {
                let row = tx.query_row("SELECT vehicle_id, data FROM maintenance_events WHERE id=?1", [&request.entity_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).optional()?.ok_or(StorageError::NotFound)?;
                let data: Value = serde_json::from_str(&row.1).map_err(|e| StorageError::Catalog(e.to_string()))?;
                ("MAINTENANCE_EVENT", row.0, data["revision"].as_u64().ok_or(StorageError::InvalidAction)?, data)
            }
            (EntityType::MaintenanceAction, ReplacementValues::MaintenanceAction(_)) => {
                let row = tx.query_row("SELECT e.vehicle_id, a.revision, a.data FROM maintenance_actions a JOIN maintenance_events e ON e.id=a.event_id WHERE a.id=?1", [&request.entity_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, u64>(1)?, r.get::<_, String>(2)?))).optional()?.ok_or(StorageError::NotFound)?;
                ("MAINTENANCE_ACTION", row.0, row.1, serde_json::from_str(&row.2).map_err(|e| StorageError::Catalog(e.to_string()))?)
            }
            _ => return Err(StorageError::InvalidAction),
        };
        if revision != request.expected_revision.get() { return Err(StorageError::RevisionConflict); }
        let next = revision.checked_add(1).filter(|n| *n <= gear_life_domain::MAX_SAFE_INTEGER).ok_or(StorageError::InvalidAction)?;
        let mut replacement = serde_json::to_value(&request.replacement_values).map_err(|e| StorageError::Catalog(e.to_string()))?;
        let prior_values = match kind {
            "ODOMETER_READING" => prior.clone(),
            "MAINTENANCE_EVENT" => json!({"serviceDate":prior["serviceDate"],"km":prior["km"],"costCents":prior["costCents"],"notes":prior["notes"],"evidenceReference":prior["evidenceReference"]}),
            _ => json!({"vehicleComponentId":prior["vehicleComponentId"],"type":prior["type"],"findings":prior["findings"],"baselinePrecision":prior["baselinePrecision"],"ruleId":prior["ruleId"],"ruleVersion":prior["ruleVersion"]}),
        };
        for (key, value) in replacement.as_object().ok_or(StorageError::InvalidAction)? { prior[key] = value.clone(); }
        match &request.replacement_values {
            ReplacementValues::OdometerReading(value) => {
                tx.execute("UPDATE odometer_readings SET reading_date=?1, km=?2, revision=?3 WHERE id=?4", params![value.reading_date.as_str(), value.km.get(), next, request.entity_id])?;
            }
            ReplacementValues::MaintenanceEvent(value) => {
                prior["revision"] = json!(next);
                tx.execute("UPDATE maintenance_events SET service_date=?1, km=?2, cost_cents=?3, data=?4 WHERE id=?5", params![value.service_date.as_str(), value.km.get(), value.cost_cents.map(|v| v.get()), prior.to_string(), request.entity_id])?;
            }
            ReplacementValues::MaintenanceAction(value) => {
                let component: Option<(i64, String, String)> = tx.query_row("SELECT c.snapshot_id, c.definition_id, v.usage_profile FROM vehicle_components c JOIN vehicles v ON v.id=c.vehicle_id WHERE c.id=?1 AND c.vehicle_id=?2", params![value.vehicle_component_id.0, vehicle], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional()?;
                let (snapshot, definition, profile) = component.ok_or(StorageError::InvalidAction)?;
                let rule: Option<gear_life_domain::ReferenceRule> = tx.query_row("SELECT data FROM catalog_rules WHERE snapshot_id=?1 AND component_id=?2 AND json_extract(data, '$.usageProfile')=?3", params![snapshot, definition, profile], |r| r.get::<_, String>(0)).optional()?.map(|data| serde_json::from_str(&data).map_err(|e| StorageError::Catalog(e.to_string()))).transpose()?;
                match (&value.rule_id, value.rule_version, &rule) {
                    (None, None, _) => {},
                    (Some(id), Some(version), Some(rule)) if *id == rule.rule_id && version == rule.version => {},
                    _ => return Err(StorageError::InvalidAction),
                }
                replacement["ruleId"] = json!(rule.as_ref().map(|r| &r.rule_id));
                replacement["ruleVersion"] = json!(rule.as_ref().map(|r| r.version));
                prior["ruleId"] = replacement["ruleId"].clone();
                prior["ruleVersion"] = replacement["ruleVersion"].clone();
                let action_type = serde_json::to_value(value.r#type).map_err(|e| StorageError::Catalog(e.to_string()))?;
                tx.execute("UPDATE maintenance_actions SET component_id=?1, action_type=?2, snapshot_id=?3, rule_id=?4, data=?5, revision=?6 WHERE id=?7", params![value.vehicle_component_id.0, action_type.as_str(), rule.as_ref().map(|_| snapshot), rule.as_ref().map(|v| &v.rule_id.0), prior.to_string(), next, request.entity_id])?;
            }
            _ => return Err(StorageError::InvalidAction),
        }
        let conflict: bool = tx.query_row("WITH observations AS (SELECT reading_date AS date, km FROM odometer_readings WHERE vehicle_id=?1 UNION ALL SELECT service_date, km FROM maintenance_events WHERE vehicle_id=?1) SELECT EXISTS(SELECT 1 FROM observations a JOIN observations b ON a.date < b.date WHERE a.km > b.km)", [&vehicle], |r| r.get(0))?;
        if conflict { return Err(StorageError::ChronologyConflict); }
        let audit_id = id(&tx)?;
        let now = timestamp(&tx)?;
        tx.execute("INSERT INTO correction_audits VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)", params![audit_id, vehicle, kind, request.entity_id, revision, next, prior_values.to_string(), replacement.to_string(), request.reason.trim(), now])?;
        tx.commit()?;
        serde_json::from_value(json!({"revision":next,"auditId":audit_id,"affectedEntityIds":[request.entity_id]})).map_err(|e| StorageError::Catalog(e.to_string()))
    }

    pub fn correction_records(&self, vehicle: &str) -> Result<CorrectionRecords, StorageError> {
        self.get_vehicle(vehicle)?;
        let mut statement = self.connection.prepare("SELECT id, reading_date, km, created_at, revision FROM odometer_readings WHERE vehicle_id=?1 ORDER BY reading_date DESC, km DESC, created_at DESC, id DESC")?;
        let readings = statement.query_map([vehicle], |r| Ok(json!({"readingId":r.get::<_,String>(0)?,"vehicleId":vehicle,"readingDate":r.get::<_,String>(1)?,"km":r.get::<_,u64>(2)?,"createdAt":r.get::<_,String>(3)?,"revision":r.get::<_,u64>(4)?})))?.collect::<Result<Vec<_>,_>>()?;
        let mut statement = self.connection.prepare("SELECT id, entity_type, entity_id, prior_revision, new_revision, prior_values, new_values, reason, corrected_at FROM correction_audits WHERE vehicle_id=?1 ORDER BY corrected_at DESC, rowid DESC")?;
        let rows = statement.query_map([vehicle], |r| Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,u64>(3)?,r.get::<_,u64>(4)?,r.get::<_,String>(5)?,r.get::<_,String>(6)?,r.get::<_,String>(7)?,r.get::<_,String>(8)?)))?;
        let mut audits = Vec::new();
        for row in rows { let (id, kind, entity, old, new, before, after, reason, at) = row?; audits.push(json!({"auditId":id,"entityType":kind,"entityId":entity,"priorRevision":old,"newRevision":new,"priorValues":serde_json::from_str::<Value>(&before).map_err(|e| StorageError::Catalog(e.to_string()))?,"newValues":serde_json::from_str::<Value>(&after).map_err(|e| StorageError::Catalog(e.to_string()))?,"reason":reason,"correctedAt":at})); }
        let mut statement = self.connection.prepare("SELECT a.id, a.revision FROM maintenance_actions a JOIN maintenance_events e ON e.id=a.event_id WHERE e.vehicle_id=?1")?;
        let revisions = statement.query_map([vehicle], |r| Ok((r.get::<_,String>(0)?,r.get::<_,u64>(1)?)))?.collect::<Result<std::collections::HashMap<_,_>,_>>()?;
        serde_json::from_value(json!({"readings":readings,"audits":audits,"actionRevisions":revisions})).map_err(|e| StorageError::Catalog(e.to_string()))
    }
}
