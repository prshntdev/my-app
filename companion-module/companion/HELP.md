# Prashant Companion module

One Bitfocus Companion connection talks to the **module host** (`yarn start` → WebSocket `127.0.0.1:8877`). Every folder plugin (Pixy, Soundboard, RGB, Case Temps, …) shows up as actions/presets under that connection — you do **not** need a separate Companion module install per app.

## Setup

1. Start the host (`http://127.0.0.1:3333/`)
2. In Companion, import `companion-module/prashant-companion-*.tgz`
3. Add connection **Prashant Companion** → host `127.0.0.1`, port `8877`

## Per-plugin controls

### Pixy (PTZ + mode)
- **Presets → Pixy PTZ**: hold-to-move pad (↑↓←→ diagonals, zoom), center, stop  
  (button **down** = move, **up** = stop)
- **Presets → Pixy Mode**: Manual / Tracking / Privacy
- **Presets → Pixy Service**: Start / Stop bridge
- Actions also include goto position, presets, gestures, mic mode

### Soundboard
- Cue play/stop, stop all, playlist next/previous + feedbacks

### Case RGB / Case Temps
- Apply color, lights off
- Start / stop temp push

### Any other plugin
- Dynamic `Plugin: command` actions from each module’s `module.json`
- Or use **Plugin command** and pick plugin + command manually

The Companion module does not store cue/camera data locally; it proxies to the running host.
