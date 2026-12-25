# Repository storage

This crate uses rusqlite's `bundled` feature to build its own SQLite, so it does not depend on the host's SQLite installation. Callers provide the database path; `open_in_memory` is available for isolated use. Opening a database enables foreign keys and recursive triggers and applies all pending migrations. Initialization errors never delete or reset the database.

Schema versions are stored in SQLite's `user_version` pragma. Migrations are applied together in one transaction, including the version updates. Catalog version metadata is immutable after insertion.
