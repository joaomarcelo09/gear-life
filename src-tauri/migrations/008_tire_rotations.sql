CREATE UNIQUE INDEX vehicle_components_vehicle_id ON vehicle_components(vehicle_id, id);
CREATE TABLE tire_assignment_revisions (
    vehicle_id TEXT PRIMARY KEY REFERENCES vehicles(id),
    revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0)
);
CREATE TABLE tire_initial_assignments (
    vehicle_id TEXT NOT NULL REFERENCES tire_assignment_revisions(vehicle_id),
    position TEXT NOT NULL CHECK(position IN ('FL', 'FR', 'RL', 'RR')),
    component_id TEXT NOT NULL,
    PRIMARY KEY(vehicle_id, position),
    UNIQUE(vehicle_id, component_id),
    FOREIGN KEY(vehicle_id, component_id) REFERENCES vehicle_components(vehicle_id, id)
);
CREATE TABLE tire_current_assignments (
    vehicle_id TEXT NOT NULL REFERENCES tire_assignment_revisions(vehicle_id),
    position TEXT NOT NULL CHECK(position IN ('FL', 'FR', 'RL', 'RR')),
    component_id TEXT NOT NULL,
    PRIMARY KEY(vehicle_id, position),
    UNIQUE(vehicle_id, component_id),
    FOREIGN KEY(vehicle_id, component_id) REFERENCES vehicle_components(vehicle_id, id)
);
CREATE TABLE tire_rotations (
    id TEXT PRIMARY KEY,
    vehicle_id TEXT NOT NULL REFERENCES tire_assignment_revisions(vehicle_id),
    rotation_date TEXT NOT NULL,
    km INTEGER NOT NULL CHECK(km >= 0),
    notes TEXT,
    revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0),
    assignment_revision INTEGER NOT NULL CHECK(assignment_revision > 0),
    UNIQUE(vehicle_id, id),
    UNIQUE(vehicle_id, assignment_revision)
);
CREATE TABLE tire_rotation_positions (
    vehicle_id TEXT NOT NULL,
    rotation_id TEXT NOT NULL,
    position TEXT NOT NULL CHECK(position IN ('FL', 'FR', 'RL', 'RR')),
    before_component_id TEXT NOT NULL,
    after_component_id TEXT NOT NULL,
    PRIMARY KEY(rotation_id, position),
    UNIQUE(rotation_id, before_component_id),
    UNIQUE(rotation_id, after_component_id),
    FOREIGN KEY(vehicle_id, rotation_id) REFERENCES tire_rotations(vehicle_id, id),
    FOREIGN KEY(vehicle_id, before_component_id) REFERENCES vehicle_components(vehicle_id, id),
    FOREIGN KEY(vehicle_id, after_component_id) REFERENCES vehicle_components(vehicle_id, id)
);
CREATE INDEX tire_rotations_vehicle_date ON tire_rotations(vehicle_id, rotation_date);
