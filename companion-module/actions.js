'use strict'

function buildDynamicPluginActions(instance) {
	const modules = typeof instance.getModules === 'function' ? instance.getModules() : []
	const curated = new Set(['soundboard', 'pixy'])
	const actions = {}

	for (const mod of modules) {
		if (!mod?.id || curated.has(mod.id) || mod.status !== 'running') continue
		const commands = Array.isArray(mod.commands) ? mod.commands : []
		for (const entry of commands) {
			const command = typeof entry === 'string' ? entry : entry?.name
			if (!command) continue
			const params = typeof entry === 'object' && Array.isArray(entry.params) ? entry.params : []
			const actionId = `plugin_${mod.id}_${command}`.replace(/[^a-zA-Z0-9_]/g, '_')
			actions[actionId] = {
				name: `${mod.name || mod.id}: ${command}`,
				description: `Runs ${mod.id}.${command} via the host module contract`,
				options: params.map((param) => ({
					type: 'textinput',
					id: param,
					label: param,
					default: '',
				})),
				callback: (action) => {
					const values = {}
					for (const param of params) {
						const raw = action.options?.[param]
						if (raw != null && String(raw).trim() !== '') values[param] = raw
					}
					instance.pluginCommand(mod.id, command, values)
				},
			}
		}
	}

	const moduleChoices = modules.map((m) => ({ id: m.id, label: `${m.name || m.id} (${m.status})` }))
	actions.plugin_command = {
		name: 'Plugin command',
		description: 'Call any loaded host plugin by id + command (from module.json contract)',
		options: [
			{
				type: 'dropdown',
				id: 'plugin',
				label: 'Plugin',
				default: moduleChoices[0]?.id || '',
				choices: moduleChoices.length ? moduleChoices : [{ id: '', label: '(No plugins)' }],
			},
			{ type: 'textinput', id: 'command', label: 'Command', default: 'status' },
			{
				type: 'textinput',
				id: 'paramsJson',
				label: 'Params JSON (optional)',
				default: '{}',
			},
		],
		callback: (action) => {
			const plugin = String(action.options?.plugin || '').trim()
			const command = String(action.options?.command || '').trim()
			if (!plugin || !command) return
			let params = {}
			try {
				params = JSON.parse(action.options?.paramsJson || '{}')
			} catch (_) {
				params = {}
			}
			instance.pluginCommand(plugin, command, params && typeof params === 'object' ? params : {})
		},
	}

	return actions
}

function getActionDefinitions(instance) {
	const cues = instance.getCues ? instance.getCues() : []
	const choices = cues.map((c) => ({ id: c.id, label: c.name || c.id }))
	const defaultChoice = choices.length > 0 ? choices[0].id : ''

	return {
		...buildDynamicPluginActions(instance),
		play_cue: {
			name: 'Play cue',
			description: 'Start playing the selected cue',
			options: [
				{
					type: 'dropdown',
					id: 'cueId',
					label: 'Cue',
					default: defaultChoice,
					choices: choices.length > 0 ? choices : [{ id: '', label: '(No cues)' }],
				},
			],
			callback: (action) => {
				const cueId = String((action.options || {}).cueId || '').trim()
				if (cueId) instance.triggerCue(cueId)
			},
		},
		stop_cue: {
			name: 'Stop cue',
			description: 'Stop the selected cue',
			options: [
				{
					type: 'dropdown',
					id: 'cueId',
					label: 'Cue',
					default: defaultChoice,
					choices: choices.length > 0 ? choices : [{ id: '', label: '(No cues)' }],
				},
			],
			callback: (action) => {
				const cueId = String((action.options || {}).cueId || '').trim()
				if (cueId) instance.stopCue(cueId)
			},
		},
		stop_all: {
			name: 'Stop all',
			description: 'Stop all cues',
			options: [],
			callback: () => instance.stopAll(),
		},
		playlist_next: {
			name: 'Playlist next',
			description: 'Skip to next item in playlist cue',
			options: [
				{
					type: 'dropdown',
					id: 'cueId',
					label: 'Playlist cue',
					default: defaultChoice,
					choices: choices.length > 0 ? choices : [{ id: '', label: '(No cues)' }],
				},
			],
			callback: (action) => {
				const cueId = String((action.options || {}).cueId || '').trim()
				if (cueId) instance.playlistNext(cueId)
			},
		},
		playlist_previous: {
			name: 'Playlist previous',
			description: 'Skip to previous item in playlist cue',
			options: [
				{
					type: 'dropdown',
					id: 'cueId',
					label: 'Playlist cue',
					default: defaultChoice,
					choices: choices.length > 0 ? choices : [{ id: '', label: '(No cues)' }],
				},
			],
			callback: (action) => {
				const cueId = String((action.options || {}).cueId || '').trim()
				if (cueId) instance.playlistPrevious(cueId)
			},
		},
		pixy_move: {
			name: 'Pixy: Move while held',
			description: 'Starts camera movement. Pair with Pixy: Stop in the button up step; the bridge also has a 2 second deadman.',
			options: [
				{ type: 'dropdown', id: 'direction', label: 'Direction', default: 'left', choices: [
					{ id: 'left', label: 'Left' }, { id: 'right', label: 'Right' }, { id: 'up', label: 'Up' }, { id: 'down', label: 'Down' },
					{ id: 'upleft', label: 'Up left' }, { id: 'upright', label: 'Up right' }, { id: 'downleft', label: 'Down left' }, { id: 'downright', label: 'Down right' },
					{ id: 'zoomin', label: 'Zoom in' }, { id: 'zoomout', label: 'Zoom out' },
				] },
				{ type: 'number', id: 'speed', label: 'Speed', default: 40, min: 1, max: 100 },
			],
			callback: (action) => instance.pixyControl({ command: 'move', direction: action.options.direction, speed: action.options.speed }),
		},
		pixy_stop: {
			name: 'Pixy: Stop movement',
			description: 'Stops pan, tilt, and zoom movement. Add this to the button up step for hold-to-move buttons.',
			options: [],
			callback: () => instance.pixyControl({ command: 'stop' }),
		},
		pixy_center: {
			name: 'Pixy: Center camera',
			options: [],
			callback: () => instance.pixyControl({ command: 'center' }),
		},
		pixy_goto: {
			name: 'Pixy: Go to position',
			description: 'Moves the camera to absolute pan, tilt, and zoom values.',
			options: [
				{ type: 'number', id: 'pan', label: 'Pan (−150 to 150)', default: 0, min: -150, max: 150 },
				{ type: 'number', id: 'tilt', label: 'Tilt (−90 to 90)', default: 0, min: -90, max: 90 },
				{ type: 'number', id: 'zoom', label: 'Zoom (100 to 150)', default: 100, min: 100, max: 150 },
			],
			callback: (action) => instance.pixyControl({ command: 'goto', ...action.options }),
		},
		pixy_mode: {
			name: 'Pixy: Set camera mode',
			description: 'Manual / Tracking / Privacy',
			options: [{ type: 'dropdown', id: 'mode', label: 'Mode', default: 'idle', choices: [
				{ id: 'idle', label: 'Manual' }, { id: 'track', label: 'Tracking' }, { id: 'privacy', label: 'Privacy' },
			] }],
			callback: (action) => instance.pixyControl({ command: 'mode', mode: action.options.mode }),
		},
		pixy_start_bridge: {
			name: 'Pixy: Start bridge',
			description: 'Start the Pixy camera bridge service',
			options: [{ type: 'number', id: 'cameraIndex', label: 'Camera index', default: 0, min: 0, max: 16 }],
			callback: (action) => instance.pixyControl({
				command: 'startBridge',
				cameraIndex: Number(action.options?.cameraIndex ?? 0),
			}),
		},
		pixy_stop_bridge: {
			name: 'Pixy: Stop bridge',
			description: 'Stop the Pixy camera bridge service',
			options: [],
			callback: () => instance.pixyControl({ command: 'stopBridge' }),
		},
		pixy_gesture: {
			name: 'Pixy: Set gesture control',
			options: [{ type: 'dropdown', id: 'state', label: 'Gesture control', default: 'on', choices: [
				{ id: 'on', label: 'On' }, { id: 'off', label: 'Off' },
			] }],
			callback: (action) => instance.pixyControl({ command: 'gesture', state: action.options.state }),
		},
		pixy_audio: {
			name: 'Pixy: Set microphone mode',
			options: [{ type: 'dropdown', id: 'mode', label: 'Mode', default: 'nc', choices: [
				{ id: 'nc', label: 'Noise cancelling' }, { id: 'live', label: 'Live' }, { id: 'org', label: 'Original' },
			] }],
			callback: (action) => instance.pixyControl({ command: 'audio', mode: action.options.mode }),
		},
		pixy_autoprivacy: {
			name: 'Pixy: Set auto privacy',
			options: [{ type: 'number', id: 'seconds', label: 'Seconds (0 disables)', default: 0, min: 0, max: 255 }],
			callback: (action) => instance.pixyControl({ command: 'autoPrivacy', seconds: action.options.seconds }),
		},
		pixy_save_preset: {
			name: 'Pixy: Save preset',
			options: [{ type: 'textinput', id: 'name', label: 'Preset name', default: '1' }],
			callback: (action) => instance.pixyControl({ command: 'savePreset', name: action.options.name }),
		},
		pixy_goto_preset: {
			name: 'Pixy: Go to preset',
			options: [{ type: 'textinput', id: 'name', label: 'Preset name', default: '1' }],
			callback: (action) => instance.pixyControl({ command: 'preset', name: action.options.name }),
		},
		rgb_apply: {
			name: 'RGB: Apply color',
			description: 'Apply case RGB color / brightness / mode via OpenRGB',
			options: [
				{ type: 'textinput', id: 'color', label: 'Color (#RRGGBB)', default: '#2f7bff' },
				{ type: 'number', id: 'brightness', label: 'Brightness', default: 80, min: 0, max: 100 },
				{ type: 'dropdown', id: 'mode', label: 'Mode', default: 'static', choices: [
					{ id: 'static', label: 'Static' }, { id: 'breathing', label: 'Breathing' },
					{ id: 'rainbow', label: 'Rainbow' }, { id: 'off', label: 'Off' },
				] },
			],
			callback: (action) => instance.pluginCommand('rgb-lights', 'apply', {
				color: action.options?.color,
				brightness: action.options?.brightness,
				mode: action.options?.mode,
			}),
		},
		rgb_off: {
			name: 'RGB: Lights off',
			options: [],
			callback: () => instance.pluginCommand('rgb-lights', 'stop'),
		},
		case_start_push: {
			name: 'Case Temps: Start push',
			options: [],
			callback: () => instance.pluginCommand('case-pusher', 'startPush'),
		},
		case_stop_push: {
			name: 'Case Temps: Stop push',
			options: [],
			callback: () => instance.pluginCommand('case-pusher', 'stopPush'),
		},
	}
}

module.exports = { getActionDefinitions }
