ALTER TABLE maintenance_actions ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
CREATE TABLE correction_audits (
    id TEXT PRIMARY KEY,
    vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    prior_revision INTEGER NOT NULL,
    new_revision INTEGER NOT NULL,
    prior_values TEXT NOT NULL,
    new_values TEXT NOT NULL,
    reason TEXT NOT NULL,
    corrected_at TEXT NOT NULL
);
CREATE TRIGGER correction_audits_no_update BEFORE UPDATE ON correction_audits BEGIN SELECT RAISE(ABORT, 'correction audit is immutable'); END;
CREATE TRIGGER correction_audits_no_delete BEFORE DELETE ON correction_audits BEGIN SELECT RAISE(ABORT, 'correction audit is immutable'); END;
