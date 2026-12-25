CREATE TABLE catalog_snapshots (
    id INTEGER PRIMARY KEY,
    catalog_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    snapshot TEXT NOT NULL,
    UNIQUE (catalog_id, version)
);
CREATE TABLE catalog_templates (
    snapshot_id INTEGER NOT NULL REFERENCES catalog_snapshots(id),
    external_id TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (snapshot_id, external_id)
);
CREATE TABLE catalog_sources (
    snapshot_id INTEGER NOT NULL REFERENCES catalog_snapshots(id),
    external_id TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (snapshot_id, external_id)
);
CREATE TABLE catalog_components (
    snapshot_id INTEGER NOT NULL REFERENCES catalog_snapshots(id),
    external_id TEXT NOT NULL,
    template_id TEXT NOT NULL,
    parent_id TEXT,
    data TEXT NOT NULL,
    PRIMARY KEY (snapshot_id, external_id),
    FOREIGN KEY (snapshot_id, template_id) REFERENCES catalog_templates(snapshot_id, external_id),
    FOREIGN KEY (snapshot_id, parent_id) REFERENCES catalog_components(snapshot_id, external_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE catalog_rules (
    snapshot_id INTEGER NOT NULL REFERENCES catalog_snapshots(id),
    external_id TEXT NOT NULL,
    component_id TEXT NOT NULL,
    source_id TEXT,
    data TEXT NOT NULL,
    PRIMARY KEY (snapshot_id, external_id),
    FOREIGN KEY (snapshot_id, component_id) REFERENCES catalog_components(snapshot_id, external_id),
    FOREIGN KEY (snapshot_id, source_id) REFERENCES catalog_sources(snapshot_id, external_id)
);
CREATE TABLE catalog_template_sources (
    snapshot_id INTEGER NOT NULL,
    template_id TEXT NOT NULL,
    source_id TEXT NOT NULL,
    PRIMARY KEY (snapshot_id, template_id, source_id),
    FOREIGN KEY (snapshot_id, template_id) REFERENCES catalog_templates(snapshot_id, external_id),
    FOREIGN KEY (snapshot_id, source_id) REFERENCES catalog_sources(snapshot_id, external_id)
);
CREATE TABLE catalog_component_sources (
    snapshot_id INTEGER NOT NULL,
    component_id TEXT NOT NULL,
    source_id TEXT NOT NULL,
    PRIMARY KEY (snapshot_id, component_id, source_id),
    FOREIGN KEY (snapshot_id, component_id) REFERENCES catalog_components(snapshot_id, external_id),
    FOREIGN KEY (snapshot_id, source_id) REFERENCES catalog_sources(snapshot_id, external_id)
);
CREATE TABLE catalog_seals (snapshot_id INTEGER PRIMARY KEY REFERENCES catalog_snapshots(id));
CREATE TRIGGER catalog_snapshots_no_update BEFORE UPDATE ON catalog_snapshots BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_snapshots_no_delete BEFORE DELETE ON catalog_snapshots BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_templates_no_update BEFORE UPDATE ON catalog_templates BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_templates_no_delete BEFORE DELETE ON catalog_templates BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_templates_no_late_insert BEFORE INSERT ON catalog_templates WHEN EXISTS (SELECT 1 FROM catalog_seals WHERE snapshot_id = NEW.snapshot_id) BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_sources_no_update BEFORE UPDATE ON catalog_sources BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_sources_no_delete BEFORE DELETE ON catalog_sources BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_sources_no_late_insert BEFORE INSERT ON catalog_sources WHEN EXISTS (SELECT 1 FROM catalog_seals WHERE snapshot_id = NEW.snapshot_id) BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_components_no_update BEFORE UPDATE ON catalog_components BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_components_no_delete BEFORE DELETE ON catalog_components BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_components_no_late_insert BEFORE INSERT ON catalog_components WHEN EXISTS (SELECT 1 FROM catalog_seals WHERE snapshot_id = NEW.snapshot_id) BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_rules_no_update BEFORE UPDATE ON catalog_rules BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_rules_no_delete BEFORE DELETE ON catalog_rules BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_rules_no_late_insert BEFORE INSERT ON catalog_rules WHEN EXISTS (SELECT 1 FROM catalog_seals WHERE snapshot_id = NEW.snapshot_id) BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_template_sources_no_update BEFORE UPDATE ON catalog_template_sources BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_template_sources_no_delete BEFORE DELETE ON catalog_template_sources BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_template_sources_no_late_insert BEFORE INSERT ON catalog_template_sources WHEN EXISTS (SELECT 1 FROM catalog_seals WHERE snapshot_id = NEW.snapshot_id) BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_component_sources_no_update BEFORE UPDATE ON catalog_component_sources BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_component_sources_no_delete BEFORE DELETE ON catalog_component_sources BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_component_sources_no_late_insert BEFORE INSERT ON catalog_component_sources WHEN EXISTS (SELECT 1 FROM catalog_seals WHERE snapshot_id = NEW.snapshot_id) BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_seals_no_update BEFORE UPDATE ON catalog_seals BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
CREATE TRIGGER catalog_seals_no_delete BEFORE DELETE ON catalog_seals BEGIN SELECT RAISE(ABORT, 'catalog snapshots are immutable'); END;
