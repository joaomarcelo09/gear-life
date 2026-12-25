CREATE TABLE baseline_declarations (
    id TEXT PRIMARY KEY,
    component_id TEXT NOT NULL REFERENCES vehicle_components(id),
    data TEXT NOT NULL
);
CREATE TABLE user_references (
    id TEXT PRIMARY KEY,
    component_id TEXT NOT NULL UNIQUE REFERENCES vehicle_components(id),
    data TEXT NOT NULL
);
