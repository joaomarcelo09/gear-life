# ADR 0001: Foundation boundaries and evidence gates

Status: accepted as the initial planned architecture for milestone 1.

## Decision

Use React through typed Tauri commands with independent Rust domain logic and SQLite repositories. Initialize a local database using embedded, ordered, transactional migrations and expose a versioned foundation status command. Keep catalog revisions append-only and separate unverified data and synthetic fixtures from production material. Defer vehicle workflows and model assets until their evidence and provenance gates are met. The complete contract is in [architecture](../architecture.md).

## Rationale

These boundaries isolate platform and storage concerns, preserve historical meaning, make failures visible, and avoid presenting unsupported vehicle or asset claims as facts.

## Consequences

Adapters, migrations and shared command fixtures require cross-layer validation. A database identity row is not approval to activate a vehicle. Future publication needs enforced immutability and documented evidence; future models need legal provenance and a missing-mesh fallback. Delivery and validation remain open in the [checklist](../implementation-checklist.md).
