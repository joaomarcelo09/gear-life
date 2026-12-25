CREATE TABLE vehicles (
    id TEXT PRIMARY KEY,
    nickname TEXT NOT NULL,
    snapshot_id INTEGER NOT NULL,
    template_id TEXT NOT NULL,
    template_version INTEGER NOT NULL,
    usage_profile TEXT NOT NULL,
    created_at TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (snapshot_id, template_id) REFERENCES catalog_templates(snapshot_id, external_id)
);
CREATE TABLE vehicle_components (
    id TEXT PRIMARY KEY,
    vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
    snapshot_id INTEGER NOT NULL,
    definition_id TEXT NOT NULL,
    UNIQUE(vehicle_id, definition_id),
    FOREIGN KEY (snapshot_id, definition_id) REFERENCES catalog_components(snapshot_id, external_id)
);
CREATE TABLE odometer_readings (
    id TEXT PRIMARY KEY,
    vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
    reading_date TEXT NOT NULL,
    km INTEGER NOT NULL CHECK(km >= 0),
    created_at TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX odometer_vehicle_date ON odometer_readings(vehicle_id, reading_date);
