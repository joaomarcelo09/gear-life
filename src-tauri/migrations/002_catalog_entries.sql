CREATE TABLE catalog_entries (
    id INTEGER PRIMARY KEY,
    catalog_version_id INTEGER NOT NULL REFERENCES catalog_versions(id),
    external_id TEXT NOT NULL,
    UNIQUE (catalog_version_id, external_id)
);
