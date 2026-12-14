'use strict'

const { WebSocketServer } = require('ws')

/** Same handlers interface as OLD websocketServer; sends NODE frontend protocol (type: 'cues-updated', 'playback-time-update') and accepts NODE client messages (type: 'trigger_cue', etc.). */
let wss = null
let logFn
let handlers = null

function start(port, log, h, host = '0.0.0.0') {
	return new Promise((resolve, reject) => {
		if (wss) {
			stop().then(() => start(port, log, h, host).then(resolve, reject))
			return
		}
		if (port <= 0 || port > 65535) {
			log('warn', 'WebSocket server: port invalid or 0, not starting')
			resolve()
			return
		}
		logFn = log
		handlers = h
		try {
			wss = new WebSocketServer({ port, host })
		} catch (e) {
			logFn?.('error', 'WebSocket server: failed to create server', e)
			wss = null
			reject(e)
			return
		}

		wss.on('listening', () => {
			logFn?.('info', `WebSocket server listening on port ${port} (NODE protocol)`)
			resolve()
		})

		wss.on('error', (err) => {
			logFn?.('error', 'WebSocket server error', err)
			reject(err)
		})

		wss.on('connection', async (ws) => {
			logFn?.('info', 'WebSocket client connected')
			const h = handlers
			if (h) {
				try {
					if (typeof h.listModules === 'function') {
						const modules = await Promise.resolve(h.listModules())
						ws.send(JSON.stringify({ type: 'modules-updated', payload: { modules: Array.isArray(modules) ? modules : [] } }))
					}
					// NODE frontend expects type + payload (not event); send resolved cues so filePath = api/audio/serve/:id
					const cues = await Promise.resolve(typeof h.getCues === 'function' ? h.getCues() : [])
					ws.send(JSON.stringify({ type: 'cues-updated', payload: { cues: Array.isArray(cues) ? cues : [] } }))
					if (typeof h.getPlaybackState === 'function') {
						ws.send(JSON.stringify({ type: 'playback-time-update', payload: h.getPlaybackState() }))
					}
					if (typeof h.getPixyStatus === 'function') {
						const pixyStatus = await Promise.resolve(h.getPixyStatus()).catch((err) => ({ ok: false, error: err.message }))
						ws.send(JSON.stringify({ type: 'pixy-status-updated', payload: pixyStatus }))
					}
				} catch (e) {
					logFn?.('error', 'WebSocket: error sending initial state', e)
				}
			}

			ws.on('message', async (data) => {
				const msg = data.toString()
				try {
					const parsed = JSON.parse(msg)
					await handleMessage(parsed, ws)
				} catch (e) {
					logFn?.('warn', 'WebSocket: invalid message', msg, e)
				}
			})

			ws.on('close', () => {
				logFn?.('info', 'WebSocket client disconnected')
			})

			ws.on('error', (err) => {
				logFn?.('error', 'WebSocket client error', err)
			})
		})
	})
}

async function handleMessage(message, ws) {
	const h = handlers
	if (!h) return
	const type = message.type
	const payload = message.payload ?? {}
	const requestId = message.requestId

	// Invoke-style (request/response): all channels that expect a reply
	if (requestId) {
		const invokeChannels = [
			'save-app-config', 'get-app-config', 'get-cues',
			'generate-uuid', 'add-or-update-cue', 'delete-cue', 'save-reordered-cues', 'get-media-duration',
			'upload-audio', 'clear-all-audio'
		]
		if (invokeChannels.includes(type)) {
			try {
				let result = null
				if (type === 'save-app-config' && typeof h.saveAppConfig === 'function') {
					result = await h.saveAppConfig(payload)
				} else if (type === 'get-app-config' && typeof h.getAppConfig === 'function') {
					result = h.getAppConfig()
				} else if (type === 'get-cues' && typeof h.getCues === 'function') {
					result = await Promise.resolve(h.getCues())
				} else if (type === 'generate-uuid' && typeof h.generateUuid === 'function') {
					result = h.generateUuid()
				} else if (type === 'add-or-update-cue' && typeof h.addOrUpdateCue === 'function') {
					result = await h.addOrUpdateCue(payload)
				} else if (type === 'delete-cue' && typeof h.deleteCue === 'function') {
					const id = typeof payload === 'string' ? payload : (payload && payload.cueId) || payload
					result = await h.deleteCue(id)
				} else if (type === 'save-reordered-cues' && typeof h.saveReorderedCues === 'function') {
					result = await h.saveReorderedCues(Array.isArray(payload) ? payload : [])
				} else if (type === 'get-media-duration' && typeof h.getMediaDuration === 'function') {
					result = await h.getMediaDuration(payload)
				} else if (type === 'upload-audio' && typeof h.uploadAudio === 'function') {
					result = await h.uploadAudio(payload)
				} else if (type === 'clear-all-audio' && typeof h.clearAllAudio === 'function') {
					result = await h.clearAllAudio()
				} else {
					ws.send(JSON.stringify({ type: `${type}_response`, requestId, error: 'Handler not available' }))
					return
				}
				ws.send(JSON.stringify({ type: `${type}_response`, requestId, payload: result != null ? result : { success: true } }))
			} catch (e) {
				logFn?.('error', 'WebSocket invoke error', type, e)
				ws.send(JSON.stringify({ type: `${type}_response`, requestId, error: (e && e.message) || 'Error' }))
			}
			return
		}
	}

	// Plugin-targeted contract: { type:'plugin_command', payload:{ plugin, command, ... } }
	// or top-level { plugin, command, ... }
	const pluginId = message.plugin || payload.plugin
	const pluginCommand = message.command || (type === 'plugin_command' ? payload.command : null)
	if (pluginId && pluginCommand && typeof h.onPluginCommand === 'function') {
		try {
			const { plugin: _p, command: _c, ...rest } = { ...payload, ...message }
			delete rest.type
			delete rest.requestId
			delete rest.plugin
			delete rest.command
			const result = await h.onPluginCommand({ plugin: pluginId, command: pluginCommand, ...rest })
			ws.send(JSON.stringify({
				type: 'plugin_command_result',
				requestId,
				payload: { plugin: pluginId, command: pluginCommand, result },
			}))
			if (pluginId === 'pixy') {
				ws.send(JSON.stringify({ type: 'pixy-status-updated', payload: result }))
			}
		} catch (err) {
			ws.send(JSON.stringify({
				type: 'plugin_command_error',
				requestId,
				payload: { plugin: pluginId, command: pluginCommand, error: err.message || 'Command failed' },
			}))
		}
		return
	}

	switch (type) {
		case 'list_modules':
			if (typeof h.listModules === 'function') {
				const modules = await Promise.resolve(h.listModules())
				ws.send(JSON.stringify({ type: 'modules-updated', requestId, payload: { modules } }))
			}
			break
		case 'trigger_cue':
		case 'play_cue':
		case 'toggle_cue':
			if (typeof payload.cueId === 'string') {
				h.onTrigger?.(payload.cueId)
			}
			break
		case 'stop_cue':
			if (typeof payload.cueId === 'string') {
				h.onStopCue?.(payload.cueId)
			}
			break
		case 'stop_all_cues':
			h.onStopAll?.()
			break
		case 'playlist_navigate':
			if (typeof payload.cueId === 'string' && payload.direction === 'next') {
				h.onPlaylistNext?.(payload.cueId)
			} else if (typeof payload.cueId === 'string' && payload.direction === 'previous') {
				h.onPlaylistPrevious?.(payload.cueId)
			}
			break
		case 'playlistNavigateNext':
			if (typeof payload.cueId === 'string') {
				h.onPlaylistNext?.(payload.cueId)
			}
			break
		case 'playlistNavigatePrevious':
			if (typeof payload.cueId === 'string') {
				h.onPlaylistPrevious?.(payload.cueId)
			}
			break
		case 'playlistJumpToItem':
			if (typeof payload.cueId === 'string' && typeof payload.targetIndex === 'number') {
				h.onPlaylistJumpToItem?.(payload.cueId, payload.targetIndex)
			}
			break
		case 'playback-time-update':
			// Echo from GUI so the same client (and any others) receive real-time time/status updates
			if (payload && typeof payload.cueId === 'string') {
				broadcastPlaybackUpdate(payload)
			}
			break
		case 'ping':
			// Response handled by client; no-op here
			break
		case 'pixy_control':
			if (typeof h.onPixyControl === 'function') {
				try {
					const status = await h.onPixyControl(payload)
					ws.send(JSON.stringify({ type: 'pixy-status-updated', payload: status }))
				} catch (err) {
					ws.send(JSON.stringify({ type: 'pixy-control-error', payload: { error: err.message || 'Pixy control failed' } }))
				}
			} else if (typeof h.onPluginCommand === 'function') {
				try {
					const status = await h.onPluginCommand({ plugin: 'pixy', ...payload, command: payload.command || 'status' })
					ws.send(JSON.stringify({ type: 'pixy-status-updated', payload: status }))
				} catch (err) {
					ws.send(JSON.stringify({ type: 'pixy-control-error', payload: { error: err.message || 'Pixy control failed' } }))
				}
			}
			break
		default:
			logFn?.('warn', 'WebSocket: unknown message type', type)
	}
}

function stop() {
	return new Promise((resolve) => {
		if (!wss) {
			resolve()
			return
		}
		const server = wss
		wss = null
		handlers = null
		server.clients.forEach((c) => {
			try {
				c.close()
			} catch (_) {}
		})
		server.close(() => {
			logFn?.('info', 'WebSocket server stopped')
			resolve()
		})
	})
}

function broadcastCuesListUpdate(cues) {
	if (!wss) return
	const msg = JSON.stringify({ type: 'cues-updated', payload: { cues } })
	wss.clients.forEach((client) => {
		if (client.readyState === 1) {
			client.send(msg)
		}
	})
}

function broadcastPlaybackUpdate(playback) {
	if (!wss) return
	const msg = JSON.stringify({ type: 'playback-time-update', payload: playback })
	wss.clients.forEach((client) => {
		if (client.readyState === 1) client.send(msg)
	})
}

/** Broadcast arbitrary message to all clients (e.g. workspace-updated, config-updated) */
function broadcast(type, payload) {
	if (!wss) return
	const msg = JSON.stringify({ type, payload: payload ?? {} })
	wss.clients.forEach((client) => {
		if (client.readyState === 1) client.send(msg)
	})
}

/** For NODE CueManager: broadcast single cue status as playback-time-update and cue_status */
function broadcastCueStatus(cueId, status, additionalData = {}) {
	if (!wss) return
	const payload = { cueId, status, ...additionalData }
	const msg1 = JSON.stringify({ type: 'playback-time-update', payload })
	const msg2 = JSON.stringify({ type: 'cue_status', payload })
	wss.clients.forEach((client) => {
		if (client.readyState === 1) {
			client.send(msg1)
			client.send(msg2)
		}
	})
}

function broadcastConfigUpdate(config) {
	broadcast('config-updated', { config })
}

function broadcastWorkspaceUpdate(workspace) {
	broadcast('workspace-updated', { workspace })
}

function isRunning() {
	return wss !== null
}

module.exports = {
	start,
	stop,
	broadcast,
	broadcastCuesListUpdate,
	broadcastPlaybackUpdate,
	broadcastCueStatus,
	broadcastConfigUpdate,
	broadcastWorkspaceUpdate,
	isRunning,
}
