'use strict'

const { combineRgb } = require('@companion-module/base')

function holdMove(direction, label, speed = 40) {
	return {
		type: 'button',
		category: 'Pixy PTZ',
		name: label,
		style: {
			text: label,
			size: '18',
			color: combineRgb(255, 255, 255),
			bgcolor: combineRgb(30, 40, 55),
		},
		steps: [
			{
				down: [{ actionId: 'pixy_move', options: { direction, speed } }],
				up: [{ actionId: 'pixy_stop', options: {} }],
			},
		],
		feedbacks: [{ feedbackId: 'pixy_connected', options: {}, style: { bgcolor: combineRgb(20, 90, 160) } }],
	}
}

function modeButton(mode, label, color) {
	return {
		type: 'button',
		category: 'Pixy Mode',
		name: label,
		style: {
			text: label,
			size: '14',
			color: combineRgb(255, 255, 255),
			bgcolor: color,
		},
		steps: [
			{
				down: [{ actionId: 'pixy_mode', options: { mode } }],
				up: [],
			},
		],
		feedbacks: [{ feedbackId: 'pixy_connected', options: {}, style: { bgcolor: combineRgb(20, 120, 70) } }],
	}
}

function getPresetDefinitions(instance) {
	const presets = []
	const cues = instance.getCues ? instance.getCues() : []
	const count = Math.max(1, cues.length)
	for (let i = 1; i <= count; i++) {
		const cue = cues[i - 1]
		const cueId = cue ? cue.id : ''
		presets.push({
			type: 'button',
			category: 'Soundboard',
			name: cue ? cue.name || `Cue ${i}` : `Cue ${i}`,
			style: {
				text: `$(instance:cue_${i}_name)`,
				size: 'auto',
				color: combineRgb(255, 255, 255),
				bgcolor: combineRgb(0, 0, 0),
			},
			steps: [
				{
					down: [{ actionId: 'play_cue', options: { cueId } }],
					up: [],
				},
			],
			feedbacks: [
				{ feedbackId: 'cue_is_playing', options: { cueId }, style: { bgcolor: combineRgb(0, 160, 0) } },
				{ feedbackId: 'cue_is_stopped', options: { cueId }, style: { bgcolor: combineRgb(80, 80, 80) } },
			],
		})
	}
	presets.push({
		type: 'button',
		category: 'Soundboard',
		name: 'Stop All',
		style: {
			text: 'STOP ALL',
			size: 'auto',
			color: combineRgb(255, 255, 255),
			bgcolor: combineRgb(200, 0, 0),
		},
		steps: [
			{
				down: [{ actionId: 'stop_all', options: {} }],
				up: [],
			},
		],
	})

	// Pixy PTZ pad (hold to move)
	presets.push(holdMove('upleft', '↖'))
	presets.push(holdMove('up', '↑'))
	presets.push(holdMove('upright', '↗'))
	presets.push(holdMove('left', '←'))
	presets.push({
		type: 'button',
		category: 'Pixy PTZ',
		name: 'Center',
		style: {
			text: '●',
			size: '24',
			color: combineRgb(255, 255, 255),
			bgcolor: combineRgb(47, 123, 255),
		},
		steps: [{ down: [{ actionId: 'pixy_center', options: {} }], up: [] }],
		feedbacks: [{ feedbackId: 'pixy_connected', options: {}, style: { bgcolor: combineRgb(20, 90, 160) } }],
	})
	presets.push(holdMove('right', '→'))
	presets.push(holdMove('downleft', '↙'))
	presets.push(holdMove('down', '↓'))
	presets.push(holdMove('downright', '↘'))
	presets.push(holdMove('zoomin', 'Zoom +'))
	presets.push(holdMove('zoomout', 'Zoom −'))
	presets.push({
		type: 'button',
		category: 'Pixy PTZ',
		name: 'Stop',
		style: {
			text: 'STOP',
			size: '14',
			color: combineRgb(255, 255, 255),
			bgcolor: combineRgb(160, 40, 40),
		},
		steps: [{ down: [{ actionId: 'pixy_stop', options: {} }], up: [] }],
	})

	presets.push(modeButton('idle', 'Manual', combineRgb(50, 55, 65)))
	presets.push(modeButton('track', 'Tracking', combineRgb(30, 90, 160)))
	presets.push(modeButton('privacy', 'Privacy', combineRgb(90, 40, 120)))

	presets.push({
		type: 'button',
		category: 'Pixy Service',
		name: 'Start bridge',
		style: {
			text: 'Start\nPixy',
			size: '14',
			color: combineRgb(255, 255, 255),
			bgcolor: combineRgb(0, 120, 60),
		},
		steps: [{ down: [{ actionId: 'pixy_start_bridge', options: { cameraIndex: 0 } }], up: [] }],
	})
	presets.push({
		type: 'button',
		category: 'Pixy Service',
		name: 'Stop bridge',
		style: {
			text: 'Stop\nPixy',
			size: '14',
			color: combineRgb(255, 255, 255),
			bgcolor: combineRgb(140, 40, 40),
		},
		steps: [{ down: [{ actionId: 'pixy_stop_bridge', options: {} }], up: [] }],
	})

	presets.push({
		type: 'button',
		category: 'Case RGB',
		name: 'Studio Blue',
		style: {
			text: 'RGB\nBlue',
			size: '14',
			color: combineRgb(255, 255, 255),
			bgcolor: combineRgb(47, 123, 255),
		},
		steps: [{
			down: [{ actionId: 'rgb_apply', options: { color: '#2f7bff', brightness: 80, mode: 'static' } }],
			up: [],
		}],
	})
	presets.push({
		type: 'button',
		category: 'Case RGB',
		name: 'Lights off',
		style: {
			text: 'RGB\nOff',
			size: '14',
			color: combineRgb(255, 255, 255),
			bgcolor: combineRgb(40, 40, 40),
		},
		steps: [{ down: [{ actionId: 'rgb_off', options: {} }], up: [] }],
	})

	presets.push({
		type: 'button',
		category: 'Case Temps',
		name: 'Start push',
		style: {
			text: 'Temps\nStart',
			size: '14',
			color: combineRgb(255, 255, 255),
			bgcolor: combineRgb(0, 120, 60),
		},
		steps: [{ down: [{ actionId: 'case_start_push', options: {} }], up: [] }],
	})
	presets.push({
		type: 'button',
		category: 'Case Temps',
		name: 'Stop push',
		style: {
			text: 'Temps\nStop',
			size: '14',
			color: combineRgb(255, 255, 255),
			bgcolor: combineRgb(140, 40, 40),
		},
		steps: [{ down: [{ actionId: 'case_stop_push', options: {} }], up: [] }],
	})

	return presets
}

module.exports = { getPresetDefinitions }
