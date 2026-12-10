# Implementation contract

## Runtime model

- `ServiceDefinition`: `name`, `group`, `sort_order`, `command`, `cwd`, `env`, `auto_start`, `stop_timeout`.
- Runtime states: `STOPPED`, `STARTING`, `RUNNING`, `STOPPING`, `EXITED`, `FAILED`.
- A controller owns all processes, isolates each service in a Unix process group or Windows process
  tree, captures stdout/stderr, and escalates from graceful termination after `stop_timeout`.
- Definitions persist as JSON below the selected data directory. Logs persist per service and are
  also held in a bounded in-memory buffer.
- Desktop mode launches directly into the always-docked Dynamic Island (`/island`). The refactored
  Settings window (`/`) opens only when clicking Settings from the system tray menu or Dynamic
  Island, and the standalone Jenkins auxiliary workbench (`/jenkins`) opens lazily on demand
  without hiding the Dynamic Island.

## HTTP and WebSocket contract

- `GET /api/health`
- `GET /api/services`
- `POST /api/services`
- `PUT /api/services/{name}`
- `DELETE /api/services/{name}`
- `PUT /api/services/{name}/group`
- `POST /api/services/{name}/start`
- `POST /api/services/{name}/stop`
- `POST /api/services/{name}/restart`
- `GET /api/services/{name}/logs?tail=500`
- `GET /api/service-groups`
- `POST /api/service-groups`
- `DELETE /api/service-groups/{name}`
- `POST /api/service-groups/{name}/start`
- `POST /api/service-groups/{name}/stop`
- `POST /api/service-groups/{name}/restart`
- `GET /api/ui-preferences` / `PUT /api/ui-preferences`: theme preference and `jenkins_enabled`
  auxiliary capability toggle.
- `GET /api/island`, `PUT /api/island/preferences`, `POST /api/island/mode`,
  `POST /api/island/layout`, `POST /api/island/drag`, `POST /api/island/open-settings`,
  `POST /api/island/open-jenkins`.
- `GET /api/app-update`: cached local update state; never performs network I/O.
- `POST /api/app-update/check`: fetch and verify the signed stable-release manifest.
- `POST /api/app-update/download`: download and verify the selected platform package.
- `POST /api/app-update/install`: stage the verified package and schedule the desktop restart; the GUI
  asks for confirmation before invoking this endpoint.
- `WS /ws/events`: JSON events with `type=status|log|island|open_settings|focus_service|theme`.
- Optional bearer token for HTTP; WebSocket accepts `?token=`.

Update responses expose `state`, `can_install`, `downloaded`, `downloaded_bytes`, `total_bytes`,
`download_progress`, and `restart_required`. `download_progress` is a percentage from `0` to `100`;
`state` is one of `idle`, `checking`, `available`, `unsupported`, `up_to_date`, `downloading`,
`downloaded`, `installing`, `restarting`, or `error`.

## Module map

- `src-tauri/src/models.rs`, `store.rs`: persistent service definitions, groups, and runtime models.
- `src-tauri/src/manager.rs`, `process_guardian.rs`, `system.rs`: process-tree lifecycle, managed
  service CPU/memory sampling, log capture, crash cleanup, and persistent process leases.
- `src-tauri/src/island.rs`, `preferences.rs`: always-docked Dynamic Island primary mode, lazy
  Settings & Jenkins desktop window lifecycle, and persisted UI preferences.
- `src-tauri/src/server.rs`: Axum HTTP, WebSocket, and embedded static surface (`/`, `/island`,
  `/jenkins`, `/quit-confirm`).
- `src-tauri/src/bin/service-console.rs`: controller, command-line client, and terminal UI.
- `src-tauri/src/main.rs`, `lib.rs`, `runtime.rs`: Tauri desktop entry, tray menu, and private
  local discovery.
- `src-tauri/src/mcp_bridge.rs`, `mcp_integration.rs`: stdio MCP bridge and Codex registration.
- `src-tauri/src/update.rs`, `update_helper.rs`: signed release discovery, verification, staging,
  atomic replacement, readiness confirmation, and rollback.
- `src-tauri/resources/static/`: bundled Next.js static export assets.
