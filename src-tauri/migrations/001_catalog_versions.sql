CREATE TABLE catalog_versions (
    id INTEGER PRIMARY KEY,
    version TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
);

CREATE TRIGGER catalog_versions_no_update
BEFORE UPDATE ON catalog_versions
BEGIN
    SELECT RAISE(ABORT, 'catalog versions are immutable');
END;

CREATE TRIGGER catalog_versions_no_delete
BEFORE DELETE ON catalog_versions
BEGIN
    SELECT RAISE(ABORT, 'catalog versions are immutable');
END;
