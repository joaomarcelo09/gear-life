use gear_life_repositories::{BackupError, Repository, SCHEMA_VERSION};
use rusqlite::Connection;
use tempfile::tempdir;

#[test]
fn snapshot_reopens_with_committed_schema_and_records() {
    let directory = tempdir().unwrap();
    let source = directory.path().join("source.sqlite3");
    let destination = directory.path().join("backup.sqlite3");
    let repository = Repository::open(&source).unwrap();
    repository.connection().execute_batch("CREATE TABLE future_history (value TEXT); INSERT INTO future_history VALUES ('committed');").unwrap();
    assert_eq!(
        repository.export_backup(&destination).unwrap(),
        SCHEMA_VERSION
    );
    let snapshot = Connection::open(&destination).unwrap();
    let version: u32 = snapshot
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap();
    let value: String = snapshot
        .query_row("SELECT value FROM future_history", [], |row| row.get(0))
        .unwrap();
    let integrity: String = snapshot
        .pragma_query_value(None, "integrity_check", |row| row.get(0))
        .unwrap();
    let violations: u32 = snapshot
        .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(
        (version, value.as_str(), integrity.as_str(), violations),
        (SCHEMA_VERSION, "committed", "ok", 0)
    );
}

#[test]
fn active_transaction_and_failed_destinations_preserve_data() {
    let directory = tempdir().unwrap();
    let source = directory.path().join("source.sqlite3");
    let destination = directory.path().join("backup.sqlite3");
    let repository = Repository::open(&source).unwrap();
    repository.connection().execute_batch("CREATE TABLE history (value TEXT); INSERT INTO history VALUES ('saved'); BEGIN; INSERT INTO history VALUES ('pending');").unwrap();
    assert!(matches!(
        repository.export_backup(&destination),
        Err(BackupError::ActiveTransaction)
    ));
    assert!(!destination.exists());
    repository.connection().execute_batch("ROLLBACK").unwrap();
    std::fs::write(&destination, b"existing").unwrap();
    assert!(matches!(
        repository.export_backup(&destination),
        Err(BackupError::DestinationExists)
    ));
    assert_eq!(std::fs::read(&destination).unwrap(), b"existing");
    assert!(matches!(
        repository.export_backup(&directory.path().join("missing/backup")),
        Err(BackupError::Destination)
    ));
    #[cfg(target_os = "linux")]
    assert!(matches!(
        repository.export_backup(std::path::Path::new("/proc/gear-life-backup.sqlite3")),
        Err(BackupError::Destination)
    ));
    let value: String = repository
        .connection()
        .query_row("SELECT value FROM history", [], |row| row.get(0))
        .unwrap();
    assert_eq!(value, "saved");
}
