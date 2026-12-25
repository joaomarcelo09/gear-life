# Domain contract

This independent library owns the domain models, boundary DTOs, value types, errors and deterministic validation. A desktop host can depend on it by path (`gear-life-domain = { path = "src/domain" }` from `src-tauri`), deserialize requests, call the applicable validator with an explicit local date, execute the operation and serialize either its named response or a `DomainError`. It has no desktop, database or clock dependency. Validation of references, authorization, chronology against stored observations, atomicity and projection calculations belongs to later implementations.

JSON uses camelCase fields, uppercase snake-case enums, opaque string IDs, ISO `YYYY-MM-DD` dates and RFC 3339 timestamps. Missing optional inputs deserialize as null; optional output fields serialize explicitly as null. Kilometres, cents, versions and revisions are integers within the JavaScript safe range; intervals and versions are positive. The fixture in `tests/fixtures` shows null cost, zero kilometres and an action. A missing cost is not zero; an unknown baseline is not zero kilometres. Boundary deserialization failures should be translated by the host to `INVALID_VALUE` or `OUT_OF_RANGE` with the relevant field when known. `DomainResult<T>` is the Rust success/error shape; transport adapters should expose the response on success and `DomainError` on failure, without leaking internal errors.

| Command | Request | Success response |
| --- | --- | --- |
| list_vehicle_templates | `ListVehicleTemplatesRequest` | `ListVehicleTemplatesResponse` |
| create_vehicle | `CreateVehicleRequest` | `CreateVehicleResponse` |
| get_vehicle | `GetVehicleRequest` | `GetVehicleResponse` |
| list_components | `ListComponentsRequest` | `ListComponentsResponse` |
| get_component_projection | `GetComponentProjectionRequest` | `GetComponentProjectionResponse` |
| get_vehicle_projections | `GetVehicleProjectionsRequest` | `GetVehicleProjectionsResponse` |
| record_odometer | `RecordOdometerRequest` | `RecordOdometerResponse` |
| record_maintenance | `RecordMaintenanceRequest` | `RecordMaintenanceResponse` |
| list_maintenance_history | `ListMaintenanceHistoryRequest` | `ListMaintenanceHistoryResponse` |
| correct_record | `CorrectRecordRequest` | `CorrectRecordResponse` |
| export_backup | `ExportBackupRequest` | `ExportBackupResponse` |

All commands can return `DomainError` with a stable code, optional field, and human-readable message. No command is implemented here. Template listing must remain empty until verified templates exist.

Evidence classes are `OFFICIAL`, `TECHNICAL_ESTIMATE`, `USER_ASSUMPTION` and `UNKNOWN`; review statuses are `DRAFT`, `VERIFIED` and `REJECTED`. Source conditions and applicability are text; audit snapshots and display preferences are JSON values. Correction requests use entity-specific replacement values and must be validated against their entity type and an explicit local date. Replacement values contain the editable fields for the selected entity; omitted optional fields represent null. A vehicle summary includes the pinned vehicle and current effective reading, while projections expose nullable reference, evidence, service, inspection and baseline data. Progress and remaining values are derived outputs, not health claims. Dates in requests and baseline dimensions must be checked with the provided validators; callers must also validate IDs and operation-specific business rules before writing.

Projection service and inspection metadata include the action, its service date and kilometres. Remaining distance uses a signed JavaScript-safe integer, including negative overdue values.

Catalog inspection rules use `INSPECTION` with optional official, reviewed inspection intervals and inspection-only reset actions. These intervals describe the next inspection; consumers must not interpret them as replacement intervals or calculate wear percentages. Missing inspection schedules remain null. Catalog successors retain all prior record identities, and synthetic provenance cannot be promoted to production.
