'use strict'

const bridgeUrl = (process.env.PIXY_BRIDGE_URL || 'http://127.0.0.1:8765').replace(/\/$/, '')

async function request(route) {
	const response = await fetch(`${bridgeUrl}${route}`, { signal: AbortSignal.timeout(3000) })
	let body
	try {
		body = await response.json()
	} catch {
		throw new Error(`Pixy bridge returned HTTP ${response.status}`)
	}
	if (!response.ok || body.ok === false) throw new Error(body.error || `Pixy bridge returned HTTP ${response.status}`)
	return body
}

async function control(input = {}) {
	const command = String(input.command || '')
	const value = (key) => input[key] == null ? '' : encodeURIComponent(String(input[key]))

	switch (command) {
		case 'status':
			return request('/status')
		case 'move': {
			const direction = String(input.direction || '')
			if (!['left', 'right', 'up', 'down', 'upleft', 'upright', 'downleft', 'downright', 'zoomin', 'zoomout'].includes(direction)) {
				throw new Error('Invalid Pixy movement direction')
			}
			const speed = Math.min(100, Math.max(1, Number(input.speed) || 40))
			return request(`/move/${direction}?speed=${speed}`)
		}
		case 'stop':
			return request('/stop')
		case 'center':
			return request('/center')
		case 'goto': {
			const params = new URLSearchParams()
			for (const key of ['pan', 'tilt', 'zoom']) if (input[key] != null && input[key] !== '') params.set(key, String(input[key]))
			return request(`/goto?${params.toString()}`)
		}
		case 'mode':
			if (!['idle', 'track', 'privacy'].includes(input.mode)) throw new Error('Invalid Pixy camera mode')
			return request(`/mode/${value('mode')}`)
		case 'gesture':
			if (!['on', 'off'].includes(input.state)) throw new Error('Gesture state must be on or off')
			return request(`/gesture/${value('state')}`)
		case 'audio':
			if (!['nc', 'live', 'org'].includes(input.mode)) throw new Error('Invalid Pixy audio mode')
			return request(`/audio/${value('mode')}`)
		case 'autoPrivacy':
			return request(`/autoprivacy/${Math.max(0, Math.min(255, Math.trunc(Number(input.seconds) || 0)))}`)
		case 'savePreset':
			return request(`/preset/save/${value('name')}`)
		case 'preset':
			return request(`/preset/${value('name')}`)
		default:
			throw new Error(`Unknown Pixy command: ${command}`)
	}
}

module.exports = { control }
