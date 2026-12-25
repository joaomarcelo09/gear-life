# Architecture boundaries

The React frontend in `src/` owns presentation. The Tauri host in `src-tauri/` owns the desktop window; `src-tauri/src/commands/` is reserved for future adapters between the frontend and backend. The `src-tauri/src/domain/` and `src-tauri/src/repositories/` paths are reserved for separate domain and persistence work and are intentionally not implemented here. `catalog/` and `assets/models/` are placeholders for local assets.

The application is local-only: its production frontend is bundled and requires no runtime internet connection. This scaffold has no database, remote service, production catalog, or application commands. Development uses a local Vite server. The default stable Tauri application identifier is `br.com.gearlife.app`.
