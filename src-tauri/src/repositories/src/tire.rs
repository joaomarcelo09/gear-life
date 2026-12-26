use super::{
    garage::{id, timestamp},
    maintenance::{reject_rotation_service_tie, validate_chronology},
    Repository, StorageError,
};
use gear_life_domain::*;
use rusqlite::{params, Connection, OptionalExtension};

fn position(value: TirePosition) -> &'static str {
    match value {
        TirePosition::Fl => "FL",
        TirePosition::Fr => "FR",
        TirePosition::Rl => "RL",
        TirePosition::Rr => "RR",
    }
}

pub(super) fn initialize(connection: &Connection, vehicle: &str) -> Result<(), StorageError> {
    let mut statement = connection.prepare("SELECT c.id, json_extract(d.data, '$.definition.position') FROM vehicle_components c JOIN catalog_components d ON d.snapshot_id=c.snapshot_id AND d.external_id=c.definition_id JOIN vehicles v ON v.id=c.vehicle_id WHERE c.vehicle_id=?1 AND v.template_id='synthetic-uno-mille-fire-2003' AND v.template_version=2 AND c.definition_id IN ('synthetic-uno-tire-a','synthetic-uno-tire-b','synthetic-uno-tire-c','synthetic-uno-tire-d')")?;
    let rows = statement
        .query_map([vehicle], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    if rows.is_empty() {
        return Ok(());
    }
    if rows.len() != 4 {
        return Err(StorageError::InvalidAction);
    }
    connection.execute(
        "INSERT INTO tire_assignment_revisions VALUES (?1,0)",
        [vehicle],
    )?;
    for (component, pos) in rows {
        connection.execute(
            "INSERT INTO tire_initial_assignments VALUES (?1,?2,?3)",
            params![vehicle, pos, component],
        )?;
        connection.execute(
            "INSERT INTO tire_current_assignments VALUES (?1,?2,?3)",
            params![vehicle, pos, component],
        )?;
    }
    Ok(())
}

pub(super) fn repair(connection: &Connection) -> Result<(), StorageError> {
    let mut statement = connection.prepare("SELECT id FROM vehicles WHERE template_id='synthetic-uno-mille-fire-2003' AND template_version=2 AND NOT EXISTS (SELECT 1 FROM tire_assignment_revisions r WHERE r.vehicle_id=vehicles.id)")?;
    let vehicles = statement
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    for vehicle in vehicles {
        initialize(connection, &vehicle)?;
    }
    connection.execute_batch("INSERT OR IGNORE INTO tire_initial_assignments (vehicle_id, position, component_id)
        SELECT r.vehicle_id, p.position, p.before_component_id FROM tire_assignment_revisions r
        JOIN tire_rotations t ON t.vehicle_id=r.vehicle_id AND t.assignment_revision=(SELECT min(assignment_revision) FROM tire_rotations WHERE vehicle_id=r.vehicle_id)
        JOIN tire_rotation_positions p ON p.rotation_id=t.id AND p.vehicle_id=t.vehicle_id;
        INSERT OR IGNORE INTO tire_initial_assignments (vehicle_id, position, component_id)
        SELECT r.vehicle_id, c.position, c.component_id FROM tire_assignment_revisions r
        JOIN tire_current_assignments c ON c.vehicle_id=r.vehicle_id
        WHERE r.revision=0 AND NOT EXISTS (SELECT 1 FROM tire_rotations t WHERE t.vehicle_id=r.vehicle_id);")?;
    Ok(())
}

fn state(connection: &Connection, vehicle: &str) -> Result<TireAssignmentState, StorageError> {
    let revision: u64 = connection
        .query_row(
            "SELECT revision FROM tire_assignment_revisions WHERE vehicle_id=?1",
            [vehicle],
            |row| row.get(0),
        )
        .optional()?
        .ok_or(StorageError::NotFound)?;
    let mut statement = connection.prepare("SELECT position, component_id FROM tire_current_assignments WHERE vehicle_id=?1 ORDER BY position")?;
    let rows = statement
        .query_map([vehicle], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let assignments = rows
        .into_iter()
        .map(|(pos, component)| {
            let position = match pos.as_str() {
                "FL" => TirePosition::Fl,
                "FR" => TirePosition::Fr,
                "RL" => TirePosition::Rl,
                "RR" => TirePosition::Rr,
                _ => return Err(StorageError::InvalidAction),
            };
            Ok(TireAssignment {
                position,
                vehicle_component_id: VehicleComponentId(component),
            })
        })
        .collect::<Result<Vec<_>, StorageError>>()?;
    let state = TireAssignmentState {
        vehicle_id: VehicleId(vehicle.into()),
        revision: Revision::new(revision).map_err(|_| StorageError::InvalidAction)?,
        assignments,
    };
    state.validate().map_err(|_| StorageError::InvalidAction)?;
    Ok(state)
}

impl Repository {
    pub fn tire_assignments(&self, vehicle: &str) -> Result<TireAssignmentState, StorageError> {
        state(&self.connection, vehicle)
    }

    pub fn tire_rotations(&self, vehicle: &str) -> Result<Vec<TireRotation>, StorageError> {
        rotations(&self.connection, vehicle)
    }

    pub fn record_tire_rotation(
        &mut self,
        request: &RecordTireRotationRequest,
    ) -> Result<TireRotation, StorageError> {
        let transaction = self.connection.transaction()?;
        let prior = super::projection::projection_conflicts(&transaction, &request.vehicle_id.0)?;
        let day: String =
            transaction.query_row("SELECT date('now','localtime')", [], |row| row.get(0))?;
        let today = CivilDate::parse(&day).map_err(|_| StorageError::InvalidAction)?;
        request
            .validate(&today)
            .map_err(|_| StorageError::InvalidAction)?;
        let current = state(&transaction, &request.vehicle_id.0)?;
        if current.revision != request.expected_revision {
            return Err(StorageError::RevisionConflict);
        }
        if !current
            .assignments
            .iter()
            .all(|item| request.before.contains(item))
        {
            return Err(StorageError::RevisionConflict);
        }
        validate_chronology(
            &transaction,
            &request.vehicle_id.0,
            request.rotation_date.as_str(),
            request.km.get(),
        )?;
        for before in &request.before {
            if request.after.iter().any(|after| {
                after.position == before.position
                    && after.vehicle_component_id != before.vehicle_component_id
            }) {
                reject_rotation_service_tie(
                    &transaction,
                    &request.vehicle_id.0,
                    request.rotation_date.as_str(),
                    request.km.get(),
                    &before.vehicle_component_id.0,
                    true,
                )?;
            }
        }
        let latest: Option<String> = transaction.query_row(
            "SELECT max(rotation_date) FROM tire_rotations WHERE vehicle_id=?1",
            [&request.vehicle_id.0],
            |row| row.get(0),
        )?;
        if latest
            .as_deref()
            .is_some_and(|date| date >= request.rotation_date.as_str())
        {
            return Err(StorageError::ChronologyConflict);
        }
        let revision = Revision::new(
            current
                .revision
                .get()
                .checked_add(1)
                .ok_or(StorageError::InvalidAction)?,
        )
        .map_err(|_| StorageError::InvalidAction)?;
        let rotation_id = id(&transaction)?;
        transaction.execute(
            "INSERT INTO tire_rotations VALUES (?1,?2,?3,?4,?5,0,?6)",
            params![
                rotation_id,
                request.vehicle_id.0,
                request.rotation_date.as_str(),
                request.km.get(),
                request.notes,
                revision.get()
            ],
        )?;
        for before in &request.before {
            let after = request
                .after
                .iter()
                .find(|item| item.position == before.position)
                .ok_or(StorageError::InvalidAction)?;
            transaction.execute(
                "INSERT INTO tire_rotation_positions VALUES (?1,?2,?3,?4,?5)",
                params![
                    request.vehicle_id.0,
                    rotation_id,
                    position(before.position),
                    before.vehicle_component_id.0,
                    after.vehicle_component_id.0
                ],
            )?;
        }
        transaction.execute(
            "DELETE FROM tire_current_assignments WHERE vehicle_id=?1",
            [&request.vehicle_id.0],
        )?;
        for item in &request.after {
            transaction.execute(
                "INSERT INTO tire_current_assignments VALUES (?1,?2,?3)",
                params![
                    request.vehicle_id.0,
                    position(item.position),
                    item.vehicle_component_id.0
                ],
            )?;
        }
        transaction.execute(
            "UPDATE tire_assignment_revisions SET revision=?2 WHERE vehicle_id=?1",
            params![request.vehicle_id.0, revision.get()],
        )?;
        super::projection::validate_vehicle(&transaction, &request.vehicle_id.0, &prior)?;
        transaction.commit()?;
        Ok(TireRotation {
            rotation_id: RotationId(rotation_id),
            vehicle_id: request.vehicle_id.clone(),
            rotation_date: request.rotation_date.clone(),
            km: request.km,
            notes: request.notes.clone(),
            revision: Revision::new(0).unwrap(),
            assignment_revision: revision,
            before: request.before.clone(),
            after: request.after.clone(),
        })
    }
}

fn rotations(connection: &Connection, vehicle: &str) -> Result<Vec<TireRotation>, StorageError> {
    state(connection, vehicle)?;
    let mut statement = connection.prepare("SELECT id, rotation_date, km, notes, revision, assignment_revision FROM tire_rotations WHERE vehicle_id=?1 ORDER BY assignment_revision")?;
    let rows = statement
        .query_map([vehicle], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, u64>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, u64>(4)?,
                row.get::<_, u64>(5)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut rotations = Vec::new();
    for (id, date, km, notes, revision, assignment_revision) in rows {
        let mut positions = connection.prepare("SELECT position, before_component_id, after_component_id FROM tire_rotation_positions WHERE rotation_id=?1 ORDER BY position")?;
        let mappings = positions
            .query_map([&id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        let mut before = Vec::new();
        let mut after = Vec::new();
        for (pos, old, new) in mappings {
            let position = match pos.as_str() {
                "FL" => TirePosition::Fl,
                "FR" => TirePosition::Fr,
                "RL" => TirePosition::Rl,
                "RR" => TirePosition::Rr,
                _ => return Err(StorageError::InvalidAction),
            };
            before.push(TireAssignment {
                position,
                vehicle_component_id: VehicleComponentId(old),
            });
            after.push(TireAssignment {
                position,
                vehicle_component_id: VehicleComponentId(new),
            });
        }
        rotations.push(TireRotation {
            rotation_id: RotationId(id),
            vehicle_id: VehicleId(vehicle.into()),
            rotation_date: CivilDate::parse(&date).map_err(|_| StorageError::InvalidAction)?,
            km: Kilometres::new(km).map_err(|_| StorageError::InvalidAction)?,
            notes,
            revision: Revision::new(revision).map_err(|_| StorageError::InvalidAction)?,
            assignment_revision: Revision::new(assignment_revision)
                .map_err(|_| StorageError::InvalidAction)?,
            before,
            after,
        });
    }
    Ok(rotations)
}

impl Repository {
    pub fn correct_tire_rotation(
        &mut self,
        rotation_id: &str,
        expected_rotation_revision: Revision,
        request: &RecordTireRotationRequest,
        reason: &str,
    ) -> Result<TireRotation, StorageError> {
        if reason.trim().is_empty() {
            return Err(StorageError::InvalidAction);
        }
        let tx = self.connection.transaction()?;
        let conflicts = super::projection::projection_conflicts(&tx, &request.vehicle_id.0)?;
        let day: String = tx.query_row("SELECT date('now','localtime')", [], |row| row.get(0))?;
        request
            .validate(&CivilDate::parse(&day).map_err(|_| StorageError::InvalidAction)?)
            .map_err(|_| StorageError::InvalidAction)?;
        let current = state(&tx, &request.vehicle_id.0)?;
        if current.revision != request.expected_revision {
            return Err(StorageError::RevisionConflict);
        }
        let history = rotations(&tx, &request.vehicle_id.0)?;
        let mut statement = tx.prepare("SELECT position, component_id FROM tire_initial_assignments WHERE vehicle_id=?1 ORDER BY position")?;
        let initial = statement
            .query_map([&request.vehicle_id.0], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        drop(statement);
        let mut previous = initial;
        let mut previous_date: Option<CivilDate> = None;
        let mut previous_km = 0;
        for entry in &history {
            let mapping = |items: &[TireAssignment]| {
                let mut values = items
                    .iter()
                    .map(|item| {
                        (
                            position(item.position).to_owned(),
                            item.vehicle_component_id.0.clone(),
                        )
                    })
                    .collect::<Vec<_>>();
                values.sort();
                values
            };
            if previous.len() != 4
                || mapping(&entry.before) != previous
                || previous_date
                    .as_ref()
                    .is_some_and(|date| date >= &entry.rotation_date)
                || entry.km.get() < previous_km
            {
                return Err(StorageError::ChronologyConflict);
            }
            previous = mapping(&entry.after);
            previous_date = Some(entry.rotation_date.clone());
            previous_km = entry.km.get();
        }
        let mut current_mapping = current
            .assignments
            .iter()
            .map(|item| {
                (
                    position(item.position).to_owned(),
                    item.vehicle_component_id.0.clone(),
                )
            })
            .collect::<Vec<_>>();
        current_mapping.sort();
        if previous != current_mapping {
            return Err(StorageError::ChronologyConflict);
        }
        let index = history
            .iter()
            .position(|item| item.rotation_id.0 == rotation_id)
            .ok_or(StorageError::NotFound)?;
        let prior = &history[index];
        if prior.revision != expected_rotation_revision {
            return Err(StorageError::RevisionConflict);
        }
        if prior.before.len() != request.before.len()
            || !prior
                .before
                .iter()
                .all(|item| request.before.contains(item))
        {
            return Err(StorageError::ChronologyConflict);
        }
        if let Some(next) = history.get(index + 1) {
            if request.after.len() != next.before.len()
                || !request.after.iter().all(|item| next.before.contains(item))
                || request.rotation_date >= next.rotation_date
                || request.km > next.km
            {
                return Err(StorageError::ChronologyConflict);
            }
        }
        if index > 0 {
            let previous = &history[index - 1];
            if request.rotation_date <= previous.rotation_date
                || request.km < previous.km
                || !previous
                    .after
                    .iter()
                    .all(|item| request.before.contains(item))
            {
                return Err(StorageError::ChronologyConflict);
            }
        }
        let conflict: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM (SELECT reading_date AS date, km FROM odometer_readings WHERE vehicle_id=?1 UNION ALL SELECT service_date, km FROM maintenance_events WHERE vehicle_id=?1 UNION ALL SELECT rotation_date, km FROM tire_rotations WHERE vehicle_id=?1 AND id<>?2) WHERE (date<=?3 AND km>?4) OR (date>?3 AND km<?4))", params![request.vehicle_id.0,rotation_id,request.rotation_date.as_str(),request.km.get()], |row| row.get(0))?;
        if conflict {
            return Err(StorageError::ChronologyConflict);
        }
        for before in &request.before {
            if request.after.iter().any(|after| {
                after.position == before.position
                    && after.vehicle_component_id != before.vehicle_component_id
            }) {
                reject_rotation_service_tie(
                    &tx,
                    &request.vehicle_id.0,
                    request.rotation_date.as_str(),
                    request.km.get(),
                    &before.vehicle_component_id.0,
                    true,
                )?;
            }
        }
        let revision = Revision::new(
            prior
                .revision
                .get()
                .checked_add(1)
                .ok_or(StorageError::InvalidAction)?,
        )
        .map_err(|_| StorageError::InvalidAction)?;
        let assignment_revision = Revision::new(
            current
                .revision
                .get()
                .checked_add(1)
                .ok_or(StorageError::InvalidAction)?,
        )
        .map_err(|_| StorageError::InvalidAction)?;
        tx.execute("UPDATE tire_rotations SET rotation_date=?1,km=?2,notes=?3,revision=?4 WHERE id=?5 AND vehicle_id=?6", params![request.rotation_date.as_str(),request.km.get(),request.notes,revision.get(),rotation_id,request.vehicle_id.0])?;
        tx.execute(
            "DELETE FROM tire_rotation_positions WHERE rotation_id=?1",
            [rotation_id],
        )?;
        for before in &request.before {
            let after = request
                .after
                .iter()
                .find(|item| item.position == before.position)
                .ok_or(StorageError::InvalidAction)?;
            tx.execute(
                "INSERT INTO tire_rotation_positions VALUES (?1,?2,?3,?4,?5)",
                params![
                    request.vehicle_id.0,
                    rotation_id,
                    position(before.position),
                    before.vehicle_component_id.0,
                    after.vehicle_component_id.0
                ],
            )?;
        }
        if index + 1 == history.len() {
            tx.execute(
                "DELETE FROM tire_current_assignments WHERE vehicle_id=?1",
                [&request.vehicle_id.0],
            )?;
            for item in &request.after {
                tx.execute(
                    "INSERT INTO tire_current_assignments VALUES (?1,?2,?3)",
                    params![
                        request.vehicle_id.0,
                        position(item.position),
                        item.vehicle_component_id.0
                    ],
                )?;
            }
        }
        tx.execute(
            "UPDATE tire_assignment_revisions SET revision=?2 WHERE vehicle_id=?1",
            params![request.vehicle_id.0, assignment_revision.get()],
        )?;
        let mut updated = prior.clone();
        updated.rotation_date = request.rotation_date.clone();
        updated.km = request.km;
        updated.notes = request.notes.clone();
        updated.before = request.before.clone();
        updated.after = request.after.clone();
        updated.revision = revision;
        let old = serde_json::to_string(prior).map_err(|_| StorageError::InvalidAction)?;
        let new = serde_json::to_string(&updated).map_err(|_| StorageError::InvalidAction)?;
        tx.execute(
            "INSERT INTO correction_audits VALUES (?1,?2,'TIRE_ROTATION',?3,?4,?5,?6,?7,?8,?9)",
            params![
                id(&tx)?,
                request.vehicle_id.0,
                rotation_id,
                prior.revision.get(),
                revision.get(),
                old,
                new,
                reason.trim(),
                timestamp(&tx)?
            ],
        )?;
        super::projection::validate_vehicle(&tx, &request.vehicle_id.0, &conflicts)?;
        tx.commit()?;
        Ok(updated)
    }
}
