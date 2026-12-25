use std::fmt;
use std::path::Path;

use rusqlite::{Connection, Transaction, TransactionBehavior};

const MIGRATIONS: &[&str] = &[
    include_str!("../../../migrations/001_catalog_versions.sql"),
    include_str!("../../../migrations/002_catalog_entries.sql"),
];

pub const SCHEMA_VERSION: u32 = MIGRATIONS.len() as u32;

#[derive(Debug)]
pub enum StorageError {
    Sqlite(rusqlite::Error),
    ForeignKeysUnavailable,
    RecursiveTriggersUnavailable,
    UnsupportedSchema { found: u32, supported: u32 },
}

impl fmt::Display for StorageError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Sqlite(error) => write!(formatter, "database error: {error}"),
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
        Ok(Self { connection })
    }

    pub fn connection(&self) -> &Connection {
        &self.connection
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
    transaction.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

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
