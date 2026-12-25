CREATE TABLE maintenance_events (
    id TEXT PRIMARY KEY,
    vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
    service_date TEXT NOT NULL,
    km INTEGER NOT NULL CHECK(km >= 0),
    cost_cents INTEGER CHECK(cost_cents >= 0),
    data TEXT NOT NULL
);
CREATE INDEX maintenance_vehicle_date ON maintenance_events(vehicle_id, service_date);
CREATE TABLE maintenance_actions (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL REFERENCES maintenance_events(id),
    component_id TEXT NOT NULL REFERENCES vehicle_components(id),
    action_type TEXT NOT NULL,
    snapshot_id INTEGER,
    rule_id TEXT,
    data TEXT NOT NULL,
    FOREIGN KEY (snapshot_id, rule_id) REFERENCES catalog_rules(snapshot_id, external_id),
    CHECK ((snapshot_id IS NULL) = (rule_id IS NULL))
);
CREATE INDEX maintenance_actions_event ON maintenance_actions(event_id);
