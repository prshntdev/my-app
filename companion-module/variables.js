'use strict'

/** Format seconds as M:SS */
function formatTime(sec) {
	const m = Math.floor(sec / 60)
	const s = Math.floor(sec % 60)
	return `${m}:${s.toString().padStart(2, '0')}`
}

/** Static variable definitions (current_cue_* and legacy cue_1..20). */
function getVariableDefinitions() {
	const definitions = []
	const initialValues = {}
	const currentPrefix = 'current_cue'
	;[
		{ id: `${currentPrefix}_name`, name: 'Currently playing cue name' },
		{ id: `${currentPrefix}_status`, name: 'Currently playing cue status' },
		{ id: `${currentPrefix}_playlist_item_name`, name: 'Currently playing playlist item name' },
		{ id: `${currentPrefix}_time_formatted`, name: 'Currently playing time (formatted)' },
		{ id: `${currentPrefix}_duration_formatted`, name: 'Currently playing duration (formatted)' },
		{ id: `${currentPrefix}_remaining_formatted`, name: 'Currently playing remaining (formatted)' },
		{ id: `${currentPrefix}_time_sec`, name: 'Currently playing time (s)' },
		{ id: `${currentPrefix}_duration_sec`, name: 'Currently playing duration (s)' },
		{ id: `${currentPrefix}_remaining_sec`, name: 'Currently playing remaining (s)' },
	].forEach((v) => definitions.push({ variableId: v.id, name: v.name }))
	initialValues[`${currentPrefix}_name`] = 'N/A'
	initialValues[`${currentPrefix}_status`] = 'stopped'
	initialValues[`${currentPrefix}_playlist_item_name`] = ''
	initialValues[`${currentPrefix}_time_formatted`] = '0:00'
	initialValues[`${currentPrefix}_duration_formatted`] = '0:00'
	initialValues[`${currentPrefix}_remaining_formatted`] = '0:00'
	initialValues[`${currentPrefix}_time_sec`] = 0
	initialValues[`${currentPrefix}_duration_sec`] = 0
	initialValues[`${currentPrefix}_remaining_sec`] = 0
	return { definitions, initialValues }
}

/** Dynamic variable definitions for cue_1_* .. cue_N_* (one set per cue). */
function getVariableDefinitionsDynamic(cues) {
	const definitions = []
	const initialValues = {}
	const count = Math.max(0, (cues && cues.length) || 0)
	for (let i = 1; i <= count; i++) {
		const prefix = `cue_${i}`
		;[
			`${prefix}_name`,
			`${prefix}_status`,
			`${prefix}_playlist_item_name`,
			`${prefix}_time_formatted`,
			`${prefix}_duration_formatted`,
			`${prefix}_remaining_formatted`,
			`${prefix}_time_sec`,
			`${prefix}_duration_sec`,
			`${prefix}_remaining_sec`,
		].forEach((variableId) =>
			definitions.push({ variableId, name: variableId.replace(prefix, `Cue ${i}`).replace(/_/g, ' ') })
		)
		initialValues[`${prefix}_name`] = (cues[i - 1] && cues[i - 1].name) || 'N/A'
		initialValues[`${prefix}_status`] = 'stopped'
		initialValues[`${prefix}_playlist_item_name`] = ''
		initialValues[`${prefix}_time_formatted`] = '0:00'
		initialValues[`${prefix}_duration_formatted`] = '0:00'
		initialValues[`${prefix}_remaining_formatted`] = '0:00'
		initialValues[`${prefix}_time_sec`] = 0
		initialValues[`${prefix}_duration_sec`] = 0
		initialValues[`${prefix}_remaining_sec`] = 0
	}
	return { definitions, initialValues }
}

/**
 * Build variable values from NODE playback state and cues.
 * playback = { playingCues: string[], totalPlaying, cueStates: { [cueId]: { status, currentTime, totalTime } } }
 */
function buildVariableValues(playback, cues) {
	const values = {}
	const currentPrefix = 'current_cue'
	const playingCues = playback.playingCues || []
	const cueStates = playback.cueStates || {}
	const firstPlayingId = playingCues.length > 0 ? playingCues[0] : null
	const cueById = (id) => (cues || []).find((c) => c.id === id)

	if (firstPlayingId) {
		const cue = cueById(firstPlayingId)
		const state = cueStates[firstPlayingId] || {}
		const status = state.status || 'playing'
		const currentTime = state.currentTime || 0
		const totalTime = state.totalTime || 0
		const remaining = Math.max(0, totalTime - currentTime)
		values[`${currentPrefix}_name`] = (cue && cue.name) || firstPlayingId
		values[`${currentPrefix}_status`] = status
		values[`${currentPrefix}_playlist_item_name`] = ''
		values[`${currentPrefix}_time_formatted`] = formatTime(currentTime)
		values[`${currentPrefix}_duration_formatted`] = formatTime(totalTime)
		values[`${currentPrefix}_remaining_formatted`] = formatTime(remaining)
		values[`${currentPrefix}_time_sec`] = currentTime
		values[`${currentPrefix}_duration_sec`] = totalTime
		values[`${currentPrefix}_remaining_sec`] = remaining
	} else {
		values[`${currentPrefix}_name`] = 'N/A'
		values[`${currentPrefix}_status`] = 'stopped'
		values[`${currentPrefix}_playlist_item_name`] = ''
		values[`${currentPrefix}_time_formatted`] = '0:00'
		values[`${currentPrefix}_duration_formatted`] = '0:00'
		values[`${currentPrefix}_remaining_formatted`] = '0:00'
		values[`${currentPrefix}_time_sec`] = 0
		values[`${currentPrefix}_duration_sec`] = 0
		values[`${currentPrefix}_remaining_sec`] = 0
	}

	const list = cues || []
	for (let i = 0; i < list.length; i++) {
		const prefix = `cue_${i + 1}`
		const cue = list[i]
		const state = cueStates[cue.id] || {}
		const status = state.status || 'stopped'
		const currentTime = state.currentTime || 0
		const totalTime = state.totalTime || 0
		values[`${prefix}_name`] = cue.name || 'N/A'
		values[`${prefix}_status`] = status
		values[`${prefix}_playlist_item_name`] = ''
		values[`${prefix}_time_formatted`] = formatTime(currentTime)
		values[`${prefix}_duration_formatted`] = formatTime(totalTime)
		values[`${prefix}_remaining_formatted`] = formatTime(Math.max(0, totalTime - currentTime))
		values[`${prefix}_time_sec`] = currentTime
		values[`${prefix}_duration_sec`] = totalTime
		values[`${prefix}_remaining_sec`] = Math.max(0, totalTime - currentTime)
	}
	return values
}

module.exports = {
	getVariableDefinitions,
	getVariableDefinitionsDynamic,
	buildVariableValues,
}
