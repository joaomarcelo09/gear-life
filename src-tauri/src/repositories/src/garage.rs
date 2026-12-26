use super::{Repository, StorageError};
use gear_life_domain::{
    catalog::{Catalog, Provenance},
    *,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::json;

pub(super) fn parse<T: serde::de::DeserializeOwned>(
    value: serde_json::Value,
) -> Result<T, StorageError> {
    serde_json::from_value(value).map_err(|error| StorageError::Catalog(error.to_string()))
}

pub(super) fn id(connection: &Connection) -> Result<String, StorageError> {
    Ok(connection.query_row("SELECT lower(hex(randomblob(16)))", [], |row| row.get(0))?)
}

pub(super) fn timestamp(connection: &Connection) -> Result<String, StorageError> {
    Ok(
        connection.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", [], |row| {
            row.get(0)
        })?,
    )
}

fn summary(connection: &Connection, vehicle_id: &str) -> Result<VehicleSummary, StorageError> {
    let (vehicle, template_data, latest_km, reading_date, _component_total) = connection.query_row(
        "SELECT v.id, v.nickname, v.template_id, v.template_version, v.usage_profile, v.created_at, v.revision, t.data, r.km, r.reading_date, (SELECT count(*) FROM vehicle_components c WHERE c.vehicle_id=v.id) FROM vehicles v JOIN catalog_templates t ON t.snapshot_id=v.snapshot_id AND t.external_id=v.template_id JOIN (SELECT id, vehicle_id, reading_date, km, created_at FROM odometer_readings UNION ALL SELECT id, vehicle_id, service_date, km, json_extract(data, '$.createdAt') FROM maintenance_events UNION ALL SELECT id, vehicle_id, rotation_date, km, rotation_date || 'T00:00:00Z' FROM tire_rotations) r ON r.id=(SELECT id FROM (SELECT id, vehicle_id, reading_date, km, created_at FROM odometer_readings UNION ALL SELECT id, vehicle_id, service_date, km, json_extract(data, '$.createdAt') FROM maintenance_events UNION ALL SELECT id, vehicle_id, rotation_date, km, rotation_date || 'T00:00:00Z' FROM tire_rotations) WHERE vehicle_id=v.id ORDER BY reading_date DESC, km DESC, created_at DESC, id DESC LIMIT 1) WHERE v.id=?1",
        [vehicle_id], |row| {
            let vehicle = json!({
                "vehicleId": row.get::<_, String>(0)?,
                "nickname": row.get::<_, String>(1)?,
                "templateId": row.get::<_, String>(2)?,
                "templateVersion": row.get::<_, u64>(3)?,
                "usageProfile": row.get::<_, String>(4)?,
                "createdAt": row.get::<_, String>(5)?,
                "revision": row.get::<_, u64>(6)?,
            });
            Ok((vehicle, row.get::<_, String>(7)?, row.get::<_, u64>(8)?, row.get::<_, String>(9)?, row.get::<_, u64>(10)?))
        }).optional()?.ok_or(StorageError::NotFound)?;
    let template: serde_json::Value = serde_json::from_str(&template_data)
        .map_err(|error| StorageError::Catalog(error.to_string()))?;
    let day: String =
        connection.query_row("SELECT date('now','localtime')", [], |row| row.get(0))?;
    let date = CivilDate::parse(&day).map_err(|e| StorageError::Catalog(e.message))?;
    let component_counts =
        super::projection::vehicle_projections(connection, vehicle_id, &date)?.counts;
    parse(json!({
        "vehicle": vehicle,
        "template": template["template"],
        "latestKm": latest_km,
        "readingDate": reading_date,
        "componentCounts": component_counts,
    }))
}

impl Repository {
    pub fn garage_templates(&self, demo: bool) -> Result<Vec<VehicleTemplate>, StorageError> {
        if !demo {
            return self.list_vehicle_templates();
        }
        let mut statement = self.connection.prepare("SELECT snapshot FROM catalog_snapshots WHERE catalog_id='synthetic' ORDER BY version DESC LIMIT 1")?;
        let snapshots = statement.query_map([], |row| row.get::<_, String>(0))?;
        let mut templates = Vec::new();
        for snapshot in snapshots {
            let catalog = Catalog::parse(&snapshot?).map_err(StorageError::Catalog)?;
            if catalog.provenance == Provenance::Synthetic {
                templates.extend(
                    catalog
                        .templates
                        .into_iter()
                        .filter(|item| item.template.review_status != ReviewStatus::Rejected)
                        .map(|item| item.template),
                );
            }
        }
        Ok(templates)
    }

    pub fn create_vehicle(
        &mut self,
        request: &CreateVehicleRequest,
        demo: bool,
    ) -> Result<VehicleSummary, StorageError> {
        let transaction = self.connection.transaction()?;
        let mut statement = transaction.prepare("SELECT id, snapshot FROM catalog_snapshots s WHERE version = (SELECT max(version) FROM catalog_snapshots WHERE catalog_id=s.catalog_id) ORDER BY catalog_id")?;
        let snapshots = statement
            .query_map([], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        drop(statement);
        let mut selected = None;
        for (snapshot_id, snapshot) in snapshots {
            let catalog = Catalog::parse(&snapshot).map_err(StorageError::Catalog)?;
            let matches = catalog.templates.iter().any(|item| {
                item.template.template_id == request.template_id
                    && item.template.version == request.template_version
            });
            let synthetic_catalog =
                catalog.provenance == Provenance::Synthetic && catalog.catalog_id == "synthetic";
            let accepted_template = catalog.templates.iter().any(|item| {
                item.template.template_id == request.template_id
                    && item.template.review_status != ReviewStatus::Rejected
            });
            let eligible = if demo {
                synthetic_catalog && accepted_template
            } else {
                catalog.production_eligible(&request.template_id).is_ok()
            };
            if matches && eligible {
                selected = Some((snapshot_id, catalog));
                break;
            }
        }
        let (snapshot_id, catalog) = selected.ok_or(StorageError::UnsupportedTemplate)?;
        let vehicle_id = id(&transaction)?;
        let now = timestamp(&transaction)?;
        let profile = serde_json::to_value(request.usage_profile.unwrap_or(UsageProfile::Normal))
            .map_err(|e| StorageError::Catalog(e.to_string()))?;
        transaction.execute(
            "INSERT INTO vehicles VALUES (?1,?2,?3,?4,?5,?6,?7,0)",
            params![
                vehicle_id,
                request.nickname.trim(),
                snapshot_id,
                request.template_id.0,
                request.template_version.get(),
                profile.as_str(),
                now
            ],
        )?;
        for component in catalog.components.iter().filter(|item| {
            item.definition.template_id == request.template_id
                && item.definition.template_version == request.template_version
        }) {
            transaction.execute(
                "INSERT INTO vehicle_components VALUES (?1,?2,?3,?4)",
                params![
                    id(&transaction)?,
                    vehicle_id,
                    snapshot_id,
                    component.definition.component_definition_id.0
                ],
            )?;
        }
        super::tire::initialize(&transaction, &vehicle_id)?;
        transaction.execute(
            "INSERT INTO odometer_readings VALUES (?1,?2,?3,?4,?5,0)",
            params![
                id(&transaction)?,
                vehicle_id,
                request.reading_date.as_str(),
                request.current_km.get(),
                now
            ],
        )?;
        let result = summary(&transaction, &vehicle_id)?;
        transaction.commit()?;
        Ok(result)
    }

    pub fn list_vehicles(&self) -> Result<Vec<VehicleSummary>, StorageError> {
        let mut statement = self
            .connection
            .prepare("SELECT id FROM vehicles ORDER BY created_at, id")?;
        let ids = statement
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        ids.iter().map(|id| summary(&self.connection, id)).collect()
    }

    pub fn get_vehicle(&self, id: &str) -> Result<VehicleSummary, StorageError> {
        summary(&self.connection, id)
    }

    pub fn list_components(
        &self,
        request: &ListComponentsRequest,
    ) -> Result<Vec<ComponentInstance>, StorageError> {
        self.get_vehicle(&request.vehicle_id.0)?;
        let mut statement = self.connection.prepare("SELECT c.id, c.definition_id, t.data, v.template_version FROM vehicle_components c JOIN vehicles v ON v.id=c.vehicle_id JOIN catalog_components t ON t.snapshot_id=c.snapshot_id AND t.external_id=c.definition_id WHERE c.vehicle_id=?1 ORDER BY c.definition_id")?;
        let rows = statement.query_map([&request.vehicle_id.0], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, u64>(3)?,
            ))
        })?;
        let mut components = Vec::new();
        for row in rows {
            let (id, definition_id, data, version) = row?;
            let data: serde_json::Value =
                serde_json::from_str(&data).map_err(|e| StorageError::Catalog(e.to_string()))?;
            let definition: ComponentDefinition = parse(data["definition"].clone())?;
            if request
                .system
                .as_ref()
                .is_some_and(|s| s != &definition.system)
            {
                continue;
            }
            if request.search.as_ref().is_some_and(|s| {
                !definition
                    .display_name
                    .to_lowercase()
                    .contains(&s.to_lowercase())
            }) {
                continue;
            }
            components.push(parse(json!({"component":{"vehicleComponentId":id,"vehicleId":request.vehicle_id.0,"componentDefinitionId":definition_id,"templateVersion":version},"definition":definition}))?);
        }
        Ok(components)
    }

    pub fn record_odometer(
        &mut self,
        request: &RecordOdometerRequest,
    ) -> Result<(OdometerReading, VehicleSummary), StorageError> {
        let transaction = self.connection.transaction()?;
        let prior = super::projection::projection_conflicts(&transaction, &request.vehicle_id.0)?;
        summary(&transaction, &request.vehicle_id.0)?;
        super::maintenance::validate_chronology(
            &transaction,
            &request.vehicle_id.0,
            request.reading_date.as_str(),
            request.kilometres.get(),
        )?;
        let reading_id = id(&transaction)?;
        let now = timestamp(&transaction)?;
        transaction.execute(
            "INSERT INTO odometer_readings VALUES (?1,?2,?3,?4,?5,0)",
            params![
                reading_id,
                request.vehicle_id.0,
                request.reading_date.as_str(),
                request.kilometres.get(),
                now
            ],
        )?;
        let reading = parse(
            json!({"readingId":reading_id,"vehicleId":request.vehicle_id.0,"readingDate":request.reading_date,"km":request.kilometres,"createdAt":now,"revision":0}),
        )?;
        super::projection::validate_vehicle(&transaction, &request.vehicle_id.0, &prior)?;
        let vehicle = summary(&transaction, &request.vehicle_id.0)?;
        transaction.commit()?;
        Ok((reading, vehicle))
    }
}
