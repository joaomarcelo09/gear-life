# Gear Life

Gear Life is a local-first Linux desktop application for vehicle maintenance. Its production catalog currently has no verified vehicle templates, so an empty template list is expected. No research lead establishes exact fitment or service schedules. The separately stored, explicitly fictional demo is for exercising the application, not maintenance advice.

## Debian package

The supported release QA host is Debian 13.8 amd64 with a graphical session, Node.js 22.22.2+, 24.15.0+ or 26+, npm, Rust and Cargo. Install the Tauri 2 build dependencies and packaging tools:

```sh
sudo apt update
sudo apt install build-essential curl wget file pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf
npm ci
npm run tauri -- build --bundles deb
```

The package is created under `src-tauri/target/release/bundle/deb/`. On a compatible Debian host, inspect and install the specific resulting file:

```sh
dpkg-deb --info path/to/gear-life.deb
dpkg-deb --contents path/to/gear-life.deb
sudo apt install ./path/to/gear-life.deb
gear-life
```

Replace the example package path with the actual filename. The build needs dependency downloads; the installed application does not need a network connection. A graphical session, WebKitGTK 4.1 and GTK 3 are required; WebGL is needed for interactive 3D. A user trial built, installed and launched an earlier configuration offline on Debian 13.8 amd64; the tracked package and full native acceptance still require verification. No package signing, publishing or update service is configured.

## Development and checks

- `npm ci` installs locked frontend dependencies; `npm run dev` starts the local Vite development server.
- `npm run typecheck`, `npm test` and `npm run build` check and build the frontend.
- `npm run tauri -- dev -- -- --demo` starts the isolated fictional demo; the installed equivalent is `gear-life --demo`.
- `cargo test --manifest-path src-tauri/src/domain/Cargo.toml`, `cargo test --manifest-path src-tauri/src/repositories/Cargo.toml`, and `cargo test --manifest-path src-tauri/Cargo.toml` run native suites. The repository `offline_acceptance` integration test uses temporary synthetic data.

Demo data is stored in `demonstracao/gear-life-demo.sqlite3` under the application data directory, separate from `gear-life.sqlite3`. Closing the application and removing only the demo directory resets it. Existing vehicles retain their pinned catalog snapshots; newer demo versions do not rewrite them. The production catalog remains empty until the documented evidence gates are met.

## Offline acceptance checklist

On a clean supported graphical host, build and inspect the Debian package. Check that the installed file list contains the executable, desktop entry and icons; confirm the embedded frontend and original hatchback model by launching the installed demo; verify that `.team`, environment files, keys, personal databases, test fixtures and unlicensed assets are absent. The frontend, GLB, catalogs and migration SQL are embedded in the executable, rather than installed as loose files. The demo catalog is embedded for explicit opt-in use. Check the package metadata and resolve runtime dependencies before disconnecting the network.

With networking disabled and a temporary `XDG_DATA_HOME` and `XDG_CONFIG_HOME`, launch `gear-life`. Confirm the production template list honestly reports unavailable and no vehicle can be created from an unverified template. Close it and launch `gear-life --demo` with the same isolated directories. Create a fictional vehicle and verify at least two components. Record a reading and a service with multiple actions, correct a record with a reason, and verify the history, audit and updated projections. Close and reopen the demo and verify persistence and the selected vehicle's pinned snapshot. Export a backup to a new path, reopen the copy independently and verify the records. Verify cancellation and an existing destination do not overwrite data.

In Explorer check assembled, exploded and isolated views, tree and mouse selection, camera reset, keyboard focus, reduced motion, and usable narrow layouts at 1024 × 720 and smaller. Check missing or corrupt model fallback and unavailable WebGL: component selection and maintenance must remain usable. Verify loading, empty and failure messages. Exercise missing or corrupt assets using an isolated development build; the installed GLB is embedded in the executable. Record the host, commands, package contents and each result; do not infer a pass from automated tests alone.

For the integrated Uno demonstration, create the illustrative Uno Mille Fire 2003 in `gear-life --demo`. New vehicles use Uno template v2 with 20 independent records, including four tires labeled A–D at their initial positions. Existing Uno v1 and hatchback v4/v5 vehicles remain pinned to their original snapshots after restart; create a new vehicle to use the expanded inventory. The v2 model is supplied separately; until available, select and maintain all components in the list. Its geometry and component locations are approximate and provide no fitment or service guidance. For an existing Uno v1, in Explorer choose **Explodido** to reveal the four service assemblies, select each by mouse and list, and check isolation and framing. Select the oil filter in the scene, isolate it, inspect its empty history, and save a test replacement. Confirm the filter remains selected and isolated, the action appears in its history, and oil, coolant and reservoir histories remain unchanged. Oil and coolant have list entries but no mesh or isolation. Restore the assembled vehicle and camera with one action, close and reopen the app, and verify persistence. Confirm older v4 and v5 demonstration vehicles remain usable. With the Uno model missing or corrupt, or WebGL unavailable, verify list selection and service entry still work and no hatchback replacement appears.

## Backups and limitations

Settings offers a local SQLite backup of committed database data, including vehicle history, catalog snapshots and corrections. The destination must not already exist. The unencrypted copy may contain personal information and must be protected; there is no restore command. Display and motion preferences are stored separately in WebView local storage and are not included in that SQLite backup. Demo exports contain demo database data only. GTK 3 and a working graphical session are required for the save dialog; cancellation creates no file.

See [architecture](docs/architecture.md), [catalog evidence](catalog/uno-mille-2003-research.md) and [model provenance](assets/models/README.md).
