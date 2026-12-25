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

## M1 integration status

The desktop host initializes its database in the application data directory and retries initialization when the catalog is requested again. The current catalog schema contains only identifiers and has no verification or template details; therefore no entry can yet qualify as a verified template. The empty catalog is intentional until M2 adds verified snapshots.

| Command | Scaffold behavior | Planned milestone |
| --- | --- | --- |
| `list_vehicle_templates` | Reads catalog metadata; returns no verified templates | M2 |
| `create_vehicle`, `get_vehicle`, `list_components` | Validates requests; returns `NOT_IMPLEMENTED` | M3 |
| `record_odometer`, `record_maintenance`, `list_maintenance_history`, `correct_record` | Validates requests; returns `NOT_IMPLEMENTED` | M3 |
| `get_component_projection`, `get_vehicle_projections` | Validates requests; returns `NOT_IMPLEMENTED` | M4 |

## Cópias de segurança

Use **Exportar cópia** para escolher onde salvar uma cópia SQLite independente dos dados locais confirmados, incluindo todas as tabelas, histórico e configurações disponíveis. Arquivos existentes não são substituídos; escolha outro nome. A cópia de demonstração contém apenas os dados da demonstração. O arquivo pode conter informações pessoais e não é criptografado pelo aplicativo: guarde-o em local seguro e controle com quem o compartilha. A exportação não envia dados pela rede nem restaura cópias.

No Linux, o seletor usa GTK 3 e requer as bibliotecas GTK 3 e uma sessão gráfica funcional; não depende de portal de arquivos ou Zenity. Se o seletor não puder ser aberto, o aplicativo informa uma falha de seleção: verifique o ambiente gráfico e tente novamente. Cancelar o diálogo não cria uma cópia.

O seletor solicita até 800 × 600 pixels, limitados à área útil do monitor com uma margem de 16 pixels em cada lado. Se a área útil não estiver disponível, solicita 800 × 600. O tamanho mínimo imposto pelo GTK e o posicionamento controlado pelo gerenciador de janelas podem limitar o ajuste, especialmente em telas muito pequenas ou no Wayland.

O seletor abre com tamanho inicial de 800 × 600; telas menores ou configurações de escala e tema podem exigir ajuste da janela pelo ambiente gráfico.

Before claiming M1 complete, run the domain and repository tests using their independent manifests, `cargo test --manifest-path src-tauri/Cargo.toml`, `cargo check --manifest-path src-tauri/Cargo.toml`, `npm run typecheck`, `npm test`, and `npm run build`. In a provisioned graphical desktop, use an isolated application data directory, launch twice and verify the empty catalog persists. Also make the database inaccessible, verify the error and retry states, and confirm existing data remains intact. These desktop gates require a graphical environment and have not been verified in this worktree.

Para abrir uma demonstração local e offline, execute `npm run tauri -- dev -- -- --demo` (ou `gear-life --demo` no aplicativo instalado). Ela usa dados fictícios em `demonstracao/gear-life-demo.sqlite3` dentro dos dados do aplicativo, separados da garagem de produção. Para reiniciar a demonstração, feche o aplicativo e remova somente essa pasta `demonstracao`. A disponibilidade dos modelos fictícios não representa verificação de aplicação veicular.
