# Milestone 1 implementation and acceptance checklist

All items are planned and unchecked. This document is an acceptance guide, not evidence that the application exists or that any check has passed. Compare against the final merged application and record actual commands, results and discrepancies during milestone acceptance. The [architecture](architecture.md), [initial decision](decisions/0001-foundation.md), [catalog evidence policy](../catalog/README.md) and [model policy](../assets/models/README.md) define the intended contract.

## Planned deliverables

- [ ] React presentation, typed invocation service and thin Tauri adapters follow the documented dependency direction; Rust domain logic remains independent of frameworks and SQL.
- [ ] Startup resolves Tauri's local application data directory, initializes SQLite and migrations, retains either usable state or a safe failure, and displays the foundation status or error.
- [ ] The initial schema, versioned readiness command, stable errors and shared cross-language fixtures meet the [architecture contract](architecture.md).
- [ ] Production catalog seeds and models are absent; synthetic fixtures are isolated and include a second distinct template. Deferred workflows are not represented as delivered.
- [ ] Catalog evidence and model provenance gates are documented; future behavior retains source versions and the domain invariants in the architecture.

## Linux setup and commands

Use a supported Linux desktop with Rust and Cargo, Node.js and its package manager, and the Tauri Linux prerequisites: a C/C++ build toolchain, `pkg-config`, WebKitGTK and GTK development libraries, and any other packages required by the Tauri version selected by the application. Exact package names vary by distribution and Tauri version. A graphical session or graphical Linux sandbox is needed for the desktop launch checks; headless build dependencies may still include the native development libraries. Resolve application data through Tauri's local data directory, not the shell's current directory.

Once the scaffold is merged, inspect its package manifest and lockfile for the chosen package manager and actual scripts. Typical npm commands below are examples to reconcile with that manifest, not claims that scripts currently exist:

- Install locked dependencies: `npm ci`; install the required Rust toolchain and Linux libraries separately.
- Develop: `npm run tauri dev`; build: `npm run tauri build`.
- Type check and frontend tests: `npm run typecheck` and `npm test`; Rust tests: `cargo test --manifest-path src-tauri/Cargo.toml`.
- Run the actual project scripts if their names differ, and record the commands and outcomes. Do not infer a pass from a missing script.

## Headless verification

- [ ] Install dependencies from the lockfile and verify the required toolchain and native libraries are available.
- [ ] Run the project's type check, frontend tests, Rust tests and production build; record actual results and failures.
- [ ] Check shared success and error fixtures against Rust serialization and TypeScript decoding. Test version 1, unsupported versions, unknown fields, missing and malformed arguments, invalid responses and invocation failures.
- [ ] Verify a fresh database reaches the expected schema; reopen it idempotently and confirm persisted rows survive. Test upgrade from a previous schema containing rows, failed migration rollback including `user_version`, and rejection of newer unsupported schema versions.
- [ ] Verify foreign keys, nonblank identifiers, positive version, composite uniqueness, and that referenced revisions cannot be cascade-deleted. Check strict tables where supported and parameterized queries.
- [ ] Test unavailable storage, failed queries, migration failure and unexpected errors for safe stable codes; never return readiness success after failure. Confirm status reads the real schema version and count, and count does not imply service status or vehicle availability.
- [ ] Exercise generic behavior with two distinct synthetic templates in temporary or isolated test storage; verify fixtures cannot become production catalog seeds.

## Graphical Linux sandbox verification

- [ ] Launch the built desktop application and development command in a graphical Linux session; confirm the loading, success, empty and failure states are legible, keyboard accessible and usable at narrow widths.
- [ ] Restart the application and confirm persistence using its Tauri-resolved local data directory; launch from a different working directory and confirm the same data location.
- [ ] Simulate an unavailable data directory or database and a migration error using disposable data; confirm the window remains usable enough to display the safe error and does not claim readiness.
- [ ] Verify offline operation after dependencies are installed and the application is built: disconnect network access, launch and exercise foundation status and persistence without network access. Restore connectivity after the check.

At milestone acceptance, review evidence and model policies, resolve all internal links, and compare this checklist with the final merged application and its test output. Record discrepancies for correction before closing the milestone.
