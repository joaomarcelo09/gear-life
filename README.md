# Gear Life

A local-first Linux desktop shell for vehicle care. The initial screen works without vehicle records or catalog data.

## Prerequisites

Install Node.js 22.22.2+, 24.15.0+, or 26+ and npm, Rust and Cargo, and the Linux Tauri 2 native dependencies. On Debian or Ubuntu these include `libwebkit2gtk-4.1-dev`, `build-essential`, `curl`, `wget`, `file`, `libxdo-dev`, `libssl-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev` and `pkg-config`. A graphical Linux session is required to launch the desktop window. Install system packages using your distribution's package manager.

## Development

- `npm ci` installs the locked frontend dependencies.
- `npm run dev` starts Vite at `http://localhost:1420`.
- `npm run typecheck` checks TypeScript.
- `npm test` runs frontend tests once.
- `npm run build` checks TypeScript and builds the frontend into `dist/`.
- `npm run tauri dev` builds and launches the desktop shell.
- `cargo check --manifest-path src-tauri/Cargo.toml` checks the native host when Linux dependencies are installed.

See [architecture](docs/architecture.md) for boundaries and local-only expectations.
