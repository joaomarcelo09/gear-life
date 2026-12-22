# Foundation architecture

This document records the approved design for milestone 1. All application behavior below is planned; implementation and verification are tracked separately in the [implementation checklist](implementation-checklist.md). The [initial decision](decisions/0001-foundation.md) records the rationale and consequences. Catalog and model inclusion are governed by the [evidence policy](../catalog/README.md) and [model policy](../assets/models/README.md).

## Boundaries and layout

React presentation and frontend state in `src/` call a typed frontend service. The service invokes a narrowly scoped Tauri command. The adapter in `src-tauri/src/commands/` validates the request, obtains managed application state and calls Rust application or repository logic. Repositories in `src-tauri/src/repositories/` own SQLite connections, migrations and queries. The domain in `src-tauri/src/domain/` contains framework-independent types and pure logic, with no React, Tauri, rendering or SQL dependencies. The composition root in `src-tauri/src/` resolves platform paths and initializes resources. Dependencies point inward toward domain logic; domain logic does not depend on adapters or storage.

Numbered SQL migrations belong in `src-tauri/migrations/`; Rust integration tests, including temporary database tests, belong in `src-tauri/tests/`. `tests/` holds shared contract fixtures and cross-layer validation material. `catalog/` is reserved for future verified, versioned catalog material and `assets/models/` for legally sourced illustrative models. Neither production catalog seeds nor a model are required in milestone 1.

## Startup and storage

The composition root resolves the application local data directory through Tauri, creates it if necessary, and opens the SQLite database there, independent of the current working directory. The exact platform path is resolved at runtime using Tauri's application identity and the user's platform configuration; it must not be hard-coded as a working-directory path. Initialize connection settings, read the schema version and apply required migrations before marking storage ready. Managed application state must retain either initialized database state or a safe initialization failure. The window remains able to display that failure; startup must never report success when initialization failed. The frontend requests foundation status and displays its result.

Embed uniquely numbered, ordered SQL migration files. Read SQLite `user_version`, reject a newer unsupported schema, and enable `foreign_keys` before migration transactions. Apply each pending migration and its version change in the same transaction. Never edit a released migration to change an existing installation: add a new migration. An injectable migration list or test-only migrations must make upgrades and rollback testable. Use parameterized SQL for values.

The planned initial schema is:

- `template_versions`: `template_id TEXT NOT NULL`, `version INTEGER NOT NULL CHECK(version > 0)`; primary key `(template_id, version)`.
- `component_definitions`: `template_id TEXT NOT NULL`, `template_version INTEGER NOT NULL`, `component_id TEXT NOT NULL`; primary key `(template_id, template_version, component_id)`. The pair `(template_id, template_version)` references `template_versions(template_id, version)` without cascading deletion of referenced records.

Reject empty or whitespace-only identifiers. Use strict SQLite tables where supported by the bundled SQLite version. These tables establish version-scoped identity and referential integrity only; they do not establish verified fitment or authorize activation. Provide no application command to update or delete catalog revisions. Published revisions are append-only; before authoring or activation exists, enforce publication immutability across definitions, rules and evidence.

## Foundation command

The planned `get_foundation_status` invocation takes `{ "request": { "apiVersion": 1 } }`. It accepts only API version 1, rejects unknown request fields, and handles missing or malformed arguments safely. Success is typed and returned only after initialization and a real readiness query succeed. The schema version and template-version count come from SQLite. For example:

```json
{ "apiVersion": 1, "databaseReady": true, "schemaVersion": 1, "installedTemplateVersionCount": 0 }
```

A safe error contains a stable code and message, for example:

```json
{ "code": "STORAGE_UNAVAILABLE", "message": "Local storage could not be opened." }
```

| Code | Meaning |
| --- | --- |
| `INVALID_REQUEST` | Invalid request or unsupported API version. |
| `STORAGE_UNAVAILABLE` | Local database could not be opened or queried. |
| `MIGRATION_FAILED` | A required migration could not be completed. |
| `UNSUPPORTED_SCHEMA` | Database was created by a newer incompatible application version. |
| `INTERNAL_ERROR` | Unexpected application failure. |
| `IPC_ERROR` | Frontend could not obtain or decode a valid command response. |

Backend failures map to stable application errors without exposing unsafe details. The TypeScript boundary normalizes framework-level invocation or decoding failures to `IPC_ERROR`. Shared success and error fixtures must verify Rust serialization and TypeScript expectations. The UI must not infer service status or vehicle availability from template counts.

## Future domain constraints

These are requirements for future work, not milestone 1 features:

- Registration must represent `UNKNOWN` explicitly rather than inventing known registration data.
- Odometer history must respect chronology; corrections must be auditable rather than silently rewriting history.
- Service actions must be atomic, and resets must follow the applicable rule rather than an implicit blanket reset.
- Projections must be deterministic for the same inputs and rules. Historical records must retain their source template and rule versions so later revisions do not silently change their meaning.
- A second distinct synthetic template must exercise generic behavior without vehicle-specific assumptions. Synthetic fixtures stay isolated from production catalog data.

Deferred MVP capability groups include vehicle and registration management, odometer and correction history, service and maintenance workflows, rule-based intervals and resets, projections, verified catalog authoring and activation, and model-based visualization. These are not delivered by the foundation status command or identity tables. See the [catalog evidence gate](../catalog/README.md) and [model policy](../assets/models/README.md) before implementing or publishing any of them.
