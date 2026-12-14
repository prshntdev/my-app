'use strict'

const { combineRgb } = require('@companion-module/base')

function getFeedbackDefinitions(context) {
	const { getPlaybackStatus, getCues, getPixyStatus } = context
	const playingStyle = {
		bgcolor: combineRgb(0, 160, 0),
		color: combineRgb(255, 255, 255),
	}
	const stoppedStyle = {
		bgcolor: combineRgb(80, 80, 80),
		color: combineRgb(255, 255, 255),
	}
	return {
		cue_is_playing: {
			type: 'boolean',
			name: 'Cue is playing',
			description: 'Highlight when the selected cue is playing',
			options: [
				{
					type: 'dropdown',
					id: 'cueId',
					label: 'Cue',
					default: '',
					choices: (getCues() || []).map((c) => ({ id: c.id, label: c.name || c.id })),
				},
			],
			defaultStyle: playingStyle,
			callback: (feedback) => {
				const cueId = String(feedback.options.cueId || '').trim()
				if (!cueId) return false
				const status = getPlaybackStatus()
				const playing = (status.playingCues || []).indexOf(cueId) !== -1
				const state = (status.cueStates || {})[cueId]
				return playing && state && state.status !== 'stopped'
			},
		},
		cue_is_stopped: {
			type: 'boolean',
			name: 'Cue is stopped',
			description: 'Highlight when the selected cue is not playing',
			options: [
				{
					type: 'dropdown',
					id: 'cueId',
					label: 'Cue',
					default: '',
					choices: (getCues() || []).map((c) => ({ id: c.id, label: c.name || c.id })),
				},
			],
			defaultStyle: stoppedStyle,
			callback: (feedback) => {
				const cueId = String(feedback.options.cueId || '').trim()
				if (!cueId) return true
				const status = getPlaybackStatus()
				return (status.playingCues || []).indexOf(cueId) === -1
			},
		},
		any_cue_playing: {
			type: 'boolean',
			name: 'Any cue playing',
			description: 'Highlight when any cue is playing',
			options: [],
			defaultStyle: playingStyle,
			callback: () => {
				const status = getPlaybackStatus()
				return (status.totalPlaying || 0) > 0
			},
		},
		pixy_connected: {
			type: 'boolean',
			name: 'Pixy bridge connected',
			description: 'Highlights when the Pixy bridge responds to control requests.',
			options: [],
			defaultStyle: playingStyle,
			callback: () => Boolean(getPixyStatus?.()?.ok),
		},
	}
}

module.exports = { getFeedbackDefinitions }
