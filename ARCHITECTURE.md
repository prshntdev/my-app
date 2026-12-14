# Prashant Apps — modular host

The app is a **central host** with a **folder plugin loader**. Each plugin is an app with its own backend contract and UI. Bitfocus Companion connects to the host WebSocket and discovers plugins/commands from the same contract.

```mermaid
flowchart TB
  Dash[Dashboard /] --> Host[Host server + module loader]
  UI1[Soundboard UI] --> Host
  UI2[Pixy UI] --> Host
  Companion[Bitfocus Companion module] <-->|WebSocket plugin_command| Host
  Host --> SB[modules/soundboard]
  Host --> Pixy[modules/pixy]
  Pixy -->|child process| Bridge[pixy_bridge.py]
  SB --> Data[./data]
```

## Layout

- `server.js` — host: Express HTTP, WebSocket, module loader
- `host/moduleLoader.js` — scans `modules/*/module.json`, starts modules, routes commands
- `dashboard/` — app launcher UI at `/`
- `modules/<id>/` — one plugin folder each
  - `module.json` — contract: id, commands, events, ui
  - `index.js` — `start`, `stop`, `handleCommand`, optional `handleHttp` / `getWsHandlers`
  - `ui/` — that app’s frontend at `/apps/<id>/`
- `companion-module/` — Companion connector (discovers modules, curated + dynamic actions)

## Contract targeting

Every command names the plugin:

- HTTP: `POST /api/:pluginId/command` with `{ "command": "move", ... }`
- WebSocket: `{ "type": "plugin_command", "payload": { "plugin": "pixy", "command": "move", ... } }`
- List: `GET /api/modules` or WS `list_modules` / `modules-updated`

## Companion integration

1. Start the host (`yarn start`).
2. Companion module connects to `ws://host:8877`.
3. Host sends `modules-updated` with each plugin’s commands.
4. Companion keeps rich Soundboard + Pixy actions, plus:
   - **Plugin command** — pick any plugin + command
   - **Dynamic actions** — auto-generated for future modules (e.g. `cpu-temp`)
5. New modules do not need a new Companion package if they declare commands in `module.json`.

Legacy WS types (`trigger_cue`, `pixy_control`, …) still work for existing buttons.

## Adding a module

1. Create `modules/my-app/module.json` + `index.js` (+ optional `ui/`).
2. Declare `commands` in the contract.
3. Implement `handleCommand(command, params, ctx)`.
4. Restart host — it appears on the dashboard and in Companion discovery.
