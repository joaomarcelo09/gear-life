CREATE TABLE IF NOT EXISTS coolant_comparisons (
    id TEXT PRIMARY KEY,
    component_id TEXT NOT NULL REFERENCES vehicle_components(id),
    data TEXT NOT NULL
);
