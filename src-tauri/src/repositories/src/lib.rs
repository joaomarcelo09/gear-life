mod corrections;
mod garage;
mod maintenance;
mod projection;
mod tire;
pub use corrections::CorrectionRecords;
pub use projection::StoredCoolantComparison;

use std::fmt;
use std::path::Path;

use gear_life_domain::{catalog::Catalog, VehicleTemplate};
use rusqlite::{params, Connection, Transaction, TransactionBehavior};

#[derive(Debug)]
pub enum BackupError {
    ActiveTransaction,
    DestinationExists,
    Destination,
    Snapshot,
}

const MIGRATIONS: &[&str] = &[
    include_str!("../../../migrations/001_catalog_versions.sql"),
    include_str!("../../../migrations/002_catalog_entries.sql"),
    include_str!("../../../migrations/003_catalog_snapshots.sql"),
    include_str!("../../../migrations/004_garage.sql"),
    include_str!("../../../migrations/005_maintenance.sql"),
    include_str!("../../../migrations/006_corrections.sql"),
    include_str!("../../../migrations/007_projection_declarations.sql"),
    include_str!("../../../migrations/008_tire_rotations.sql"),
    include_str!("../../../migrations/009_coolant_comparisons.sql"),
];

pub const SCHEMA_VERSION: u32 = MIGRATIONS.len() as u32;

#[derive(Debug)]
pub enum StorageError {
    Sqlite(rusqlite::Error),
    Catalog(String),
    NotFound,
    UnsupportedTemplate,
    ChronologyConflict,
    InvalidAction,
    RevisionConflict,
    ForeignKeysUnavailable,
    RecursiveTriggersUnavailable,
    UnsupportedSchema { found: u32, supported: u32 },
}

impl fmt::Display for StorageError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Sqlite(error) => write!(formatter, "database error: {error}"),
            Self::Catalog(error) => write!(formatter, "catalog error: {error}"),
            Self::NotFound => write!(formatter, "record not found"),
            Self::UnsupportedTemplate => write!(formatter, "unsupported template"),
            Self::RevisionConflict => write!(formatter, "stale revision"),
            Self::InvalidAction => write!(formatter, "invalid maintenance action"),
            Self::ChronologyConflict => write!(formatter, "contradictory reading"),
            Self::ForeignKeysUnavailable => {
                write!(formatter, "SQLite foreign keys could not be enabled")
            }
            Self::RecursiveTriggersUnavailable => {
                write!(formatter, "SQLite recursive triggers could not be enabled")
            }
            Self::UnsupportedSchema { found, supported } => write!(
                formatter,
                "database schema version {found} is newer than supported version {supported}"
            ),
        }
    }
}

impl std::error::Error for StorageError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Sqlite(error) => Some(error),
            _ => None,
        }
    }
}

impl From<rusqlite::Error> for StorageError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Sqlite(error)
    }
}

pub struct Repository {
    connection: Connection,
}

impl Repository {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, StorageError> {
        Self::initialize(Connection::open(path)?)
    }

    pub fn open_in_memory() -> Result<Self, StorageError> {
        Self::initialize(Connection::open_in_memory()?)
    }

    fn initialize(mut connection: Connection) -> Result<Self, StorageError> {
        connection.pragma_update(None, "foreign_keys", true)?;
        let enabled: bool =
            connection.pragma_query_value(None, "foreign_keys", |row| row.get(0))?;
        if !enabled {
            return Err(StorageError::ForeignKeysUnavailable);
        }
        connection.pragma_update(None, "recursive_triggers", true)?;
        let enabled: bool =
            connection.pragma_query_value(None, "recursive_triggers", |row| row.get(0))?;
        if !enabled {
            return Err(StorageError::RecursiveTriggersUnavailable);
        }
        migrate(&mut connection, MIGRATIONS)?;
        let mut repository = Self { connection };
        repository.load_bundled()?;
        Ok(repository)
    }

    fn load_bundled(&mut self) -> Result<(), StorageError> {
        let catalogs: Vec<serde_json::Value> =
            serde_json::from_str(include_str!("../../../../catalog/bundled.json"))
                .map_err(|error| StorageError::Catalog(error.to_string()))?;
        for catalog in catalogs {
            self.import_catalog(&catalog.to_string())?;
        }
        Ok(())
    }

    pub fn import_catalog(&mut self, json: &str) -> Result<(), StorageError> {
        let catalog = Catalog::parse(json).map_err(StorageError::Catalog)?;
        let snapshot = serde_json::to_string(&catalog)
            .map_err(|error| StorageError::Catalog(error.to_string()))?;
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        for item in &catalog.templates {
            let owned: bool = transaction.query_row(
                "SELECT EXISTS(SELECT 1 FROM catalog_templates t JOIN catalog_snapshots s ON s.id = t.snapshot_id WHERE t.external_id = ?1 AND s.catalog_id != ?2)",
                params![item.template.template_id.0, catalog.catalog_id],
                |row| row.get(0),
            )?;
            if owned {
                return Err(StorageError::Catalog("template ownership conflict".into()));
            }
        }
        let mut statement = transaction.prepare(
            "SELECT snapshot FROM catalog_snapshots WHERE catalog_id = ?1 ORDER BY version",
        )?;
        let previous = statement
            .query_map([&catalog.catalog_id], |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        drop(statement);
        for stored in previous {
            let old = Catalog::parse(&stored).map_err(StorageError::Catalog)?;
            if old.version == catalog.version {
                if old == catalog {
                    return Ok(());
                }
                return Err(StorageError::Catalog(
                    "immutable catalog version conflict".into(),
                ));
            }
            if old.version < catalog.version {
                catalog
                    .validate_successor(&old)
                    .map_err(StorageError::Catalog)?;
            } else {
                old.validate_successor(&catalog)
                    .map_err(StorageError::Catalog)?;
            }
        }
        transaction.execute(
            "INSERT INTO catalog_snapshots (catalog_id, version, snapshot) VALUES (?1, ?2, ?3)",
            params![catalog.catalog_id, catalog.version.get(), snapshot],
        )?;
        let id = transaction.last_insert_rowid();
        for item in &catalog.templates {
            transaction.execute(
                "INSERT INTO catalog_templates VALUES (?1, ?2, ?3)",
                params![
                    id,
                    item.template.template_id.0,
                    serde_json::to_string(item)
                        .map_err(|e| StorageError::Catalog(e.to_string()))?
                ],
            )?;
        }
        for item in &catalog.sources {
            transaction.execute(
                "INSERT INTO catalog_sources VALUES (?1, ?2, ?3)",
                params![
                    id,
                    item.source.source_id.0,
                    serde_json::to_string(item)
                        .map_err(|e| StorageError::Catalog(e.to_string()))?
                ],
            )?;
        }
        for item in &catalog.components {
            let definition = &item.definition;
            transaction.execute(
                "INSERT INTO catalog_components VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    id,
                    definition.component_definition_id.0,
                    definition.template_id.0,
                    definition.parent_id.as_ref().map(|v| &v.0),
                    serde_json::to_string(item)
                        .map_err(|e| StorageError::Catalog(e.to_string()))?
                ],
            )?;
        }
        for item in &catalog.rules {
            transaction.execute(
                "INSERT INTO catalog_rules VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    id,
                    item.rule_id.0,
                    item.component_definition_id.0,
                    item.source_id.as_ref().map(|v| &v.0),
                    serde_json::to_string(item)
                        .map_err(|e| StorageError::Catalog(e.to_string()))?
                ],
            )?;
        }
        for item in &catalog.templates {
            for source in &item.source_ids {
                transaction.execute(
                    "INSERT INTO catalog_template_sources VALUES (?1, ?2, ?3)",
                    params![id, item.template.template_id.0, source.0],
                )?;
            }
        }
        for item in &catalog.components {
            for source in &item.source_ids {
                transaction.execute(
                    "INSERT INTO catalog_component_sources VALUES (?1, ?2, ?3)",
                    params![id, item.definition.component_definition_id.0, source.0],
                )?;
            }
        }
        transaction.execute("INSERT INTO catalog_seals VALUES (?1)", [id])?;
        transaction.commit()?;
        Ok(())
    }

    pub fn list_vehicle_templates(&self) -> Result<Vec<VehicleTemplate>, StorageError> {
        let conflict: bool = self.connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM catalog_templates t JOIN catalog_snapshots s ON s.id = t.snapshot_id GROUP BY t.external_id HAVING count(DISTINCT s.catalog_id) > 1)",
            [],
            |row| row.get(0),
        )?;
        if conflict {
            return Err(StorageError::Catalog("template ownership conflict".into()));
        }
        let mut statement = self.connection.prepare("SELECT snapshot FROM catalog_snapshots s WHERE version = (SELECT max(version) FROM catalog_snapshots WHERE catalog_id = s.catalog_id) ORDER BY catalog_id")?;
        let snapshots = statement.query_map([], |row| row.get::<_, String>(0))?;
        let mut templates = Vec::new();
        for snapshot in snapshots {
            let catalog = Catalog::parse(&snapshot?).map_err(StorageError::Catalog)?;
            for item in &catalog.templates {
                if catalog
                    .production_eligible(&item.template.template_id)
                    .is_ok()
                {
                    templates.push(item.template.clone());
                }
            }
        }
        Ok(templates)
    }

    pub fn connection(&self) -> &Connection {
        &self.connection
    }

    pub fn export_backup(&self, destination: &Path) -> Result<u32, BackupError> {
        use rusqlite::backup::{Backup, StepResult};

        if !self.connection.is_autocommit() {
            return Err(BackupError::ActiveTransaction);
        }
        let parent = destination.parent().ok_or(BackupError::Destination)?;
        let temporary =
            tempfile::NamedTempFile::new_in(parent).map_err(|_| BackupError::Destination)?;
        let mut snapshot =
            Connection::open(temporary.path()).map_err(|_| BackupError::Destination)?;
        snapshot
            .pragma_update(None, "foreign_keys", true)
            .map_err(|_| BackupError::Snapshot)?;
        {
            let backup =
                Backup::new(&self.connection, &mut snapshot).map_err(|_| BackupError::Snapshot)?;
            if !matches!(
                backup.step(-1).map_err(|_| BackupError::Snapshot)?,
                StepResult::Done
            ) {
                return Err(BackupError::Snapshot);
            }
        }
        let integrity: String = snapshot
            .pragma_query_value(None, "integrity_check", |row| row.get(0))
            .map_err(|_| BackupError::Snapshot)?;
        let violations: u32 = snapshot
            .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |row| {
                row.get(0)
            })
            .map_err(|_| BackupError::Snapshot)?;
        if integrity != "ok" || violations != 0 {
            return Err(BackupError::Snapshot);
        }
        let version = snapshot
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .map_err(|_| BackupError::Snapshot)?;
        snapshot.close().map_err(|_| BackupError::Snapshot)?;
        temporary
            .as_file()
            .sync_all()
            .map_err(|_| BackupError::Destination)?;
        temporary.persist_noclobber(destination).map_err(|error| {
            if error.error.kind() == std::io::ErrorKind::AlreadyExists {
                BackupError::DestinationExists
            } else {
                BackupError::Destination
            }
        })?;
        Ok(version)
    }

    pub fn transaction<T>(
        &mut self,
        operation: impl FnOnce(&Transaction<'_>) -> Result<T, StorageError>,
    ) -> Result<T, StorageError> {
        let transaction = self.connection.transaction()?;
        let result = operation(&transaction)?;
        transaction.commit()?;
        Ok(result)
    }
}

fn migrate(connection: &mut Connection, migrations: &[&str]) -> Result<(), StorageError> {
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let current: u32 = transaction.pragma_query_value(None, "user_version", |row| row.get(0))?;
    let supported = migrations.len() as u32;
    if current > supported {
        return Err(StorageError::UnsupportedSchema {
            found: current,
            supported,
        });
    }
    for (index, migration) in migrations.iter().enumerate().skip(current as usize) {
        transaction.execute_batch(migration)?;
        transaction.pragma_update(None, "user_version", (index + 1) as u32)?;
    }
    if supported >= 8 {
        tire::repair(&transaction)?;
    }
    transaction.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tire_migration_failure_rolls_back_version_and_tables() {
        let mut connection = Connection::open_in_memory().unwrap();
        migrate(&mut connection, &MIGRATIONS[..7]).unwrap();
        connection
            .execute(
                "INSERT INTO catalog_versions VALUES (1, 'v1', '2026-01-01')",
                [],
            )
            .unwrap();
        connection
            .execute("CREATE TABLE tire_rotations (id TEXT)", [])
            .unwrap();
        assert!(migrate(&mut connection, MIGRATIONS).is_err());
        let version: u32 = connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        let count: u32 = connection
            .query_row("SELECT count(*) FROM catalog_versions", [], |row| {
                row.get(0)
            })
            .unwrap();
        let partial: u32 = connection
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE name = 'tire_assignment_revisions'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!((version, count, partial), (7, 1, 0));
    }

    #[test]
    fn failed_migration_rolls_back_schema_version_and_data() {
        let mut connection = Connection::open_in_memory().unwrap();
        migrate(&mut connection, &MIGRATIONS[..1]).unwrap();
        connection
            .execute(
                "INSERT INTO catalog_versions VALUES (1, 'v1', '2026-01-01')",
                [],
            )
            .unwrap();
        let migrations = [
            MIGRATIONS[0],
            "CREATE TABLE partial (id INTEGER); INSERT INTO missing VALUES (1);",
        ];
        assert!(migrate(&mut connection, &migrations).is_err());
        let version: u32 = connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        let count: u32 = connection
            .query_row("SELECT count(*) FROM catalog_versions", [], |row| {
                row.get(0)
            })
            .unwrap();
        let partial: u32 = connection
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE name = 'partial'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!((version, count, partial), (1, 1, 0));
    }
}
