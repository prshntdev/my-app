# Prashant Apps (module host)

Portable host that loads folder plugins as separate apps. Includes **Soundboard**, **Pixy Camera**, and **CPU / GPU Monitor**, a dashboard launcher, and a Bitfocus Companion module that discovers plugin commands over WebSocket.

## Start

Requires Node.js 22 and Yarn 4.

```powershell
yarn install
yarn start
```

Open [http://127.0.0.1:3333](http://127.0.0.1:3333) for the dashboard. Apps open under `/apps/<id>/`. WebSocket for Companion defaults to `127.0.0.1:8877`.

## Apps (modules)

| App | Path | UI |
|---|---|---|
| Soundboard | `modules/soundboard` | `/apps/soundboard/` |
| Pixy Camera | `modules/pixy` | `/apps/pixy/` |
| CPU / GPU Monitor | `modules/system-monitor` | `/apps/system-monitor/` |

Each module declares commands in `module.json`. The host routes:

- `POST /api/<pluginId>/command` — `{ "command": "...", ...params }`
- `GET /api/modules` — loaded plugins + contracts
- WebSocket `plugin_command` — `{ plugin, command, ... }`

To add a new app (e.g. CPU temp), create another folder under `modules/` with `module.json` + `index.js` (+ optional `ui/`) and restart.

## EMEET PIXY setup

```powershell
.\modules\pixy\setup-pixy.ps1
```

Restart the host. It starts the Python bridge from the pixy module. Set `PIXY_AUTOSTART=0` to disable. `PIXY_PORT` defaults to `8765`.

## Companion

```powershell
yarn build:module
```

Import `companion-module\prashant-companion-1.0.1.tgz` in Companion. Host `127.0.0.1`, port `8877`.

- Curated Soundboard + Pixy actions stay available.
- **Plugin command** targets any loaded module by id + command.
- Extra modules get dynamic Companion actions from their `module.json` commands.
- Existing buttons using `trigger_cue` / Pixy actions keep working.

## Audio

Browser playback is default. Server playback uses `@hamitzor/rtaudio.js` and `ffmpeg` when needed.
