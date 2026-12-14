'use strict'

const { InstanceBase, InstanceStatus } = require('@companion-module/base')
const { getConfigFields } = require('./config')
const { getActionDefinitions } = require('./actions')
const { getVariableDefinitions, getVariableDefinitionsDynamic, buildVariableValues } = require('./variables')
const { getFeedbackDefinitions } = require('./feedbacks')
const { getPresetDefinitions } = require('./presets')
const { RemoteAppClient } = require('./remoteAppClient')

class SoundboardRemoteInstance extends InstanceBase {
	constructor(internal) {
		super(internal)
		this.statusOk = InstanceStatus.Ok
		this.statusConnecting = InstanceStatus.Connecting
		this._config = { host: '127.0.0.1', websocketPort: 8877 }
		this._cues = []
		this._playback = { playingCues: [], totalPlaying: 0, cueStates: {} }
		this._pixyStatus = { ok: false, error: 'Waiting for Pixy bridge' }
		this._modules = []
		this._remoteClient = null
	}

	async init(config) {
		this._config = { ...this._config, ...config }
		this._refreshCompanionState()
		this._connect()
	}

	async configUpdated(config) {
		this._config = { ...this._config, ...config }
		this._remoteClient?.stop()
		this._connect()
	}

	async destroy() {
		this._remoteClient?.stop()
		this._remoteClient = null
	}

	_connect() {
		this.updateStatus(InstanceStatus.Connecting, 'Connecting to module host')
		this._remoteClient = new RemoteAppClient(this, this._config)
		this._remoteClient.start()
	}

	getModules() {
		return this._modules
	}

	/** Run a declared plugin command on the host (folder-plugin contract). */
	pluginCommand(plugin, command, params = {}) {
		this._remoteClient?.sendPluginCommand(plugin, command, params)
	}

	getConfigFields() {
		return getConfigFields()
	}

	getCues() {
		return this._cues
	}

	getPlaybackStatus() {
		return this._playback
	}

	triggerCue(cueId) {
		this._remoteClient?.send('trigger_cue', { cueId })
	}

	stopCue(cueId) {
		this._remoteClient?.send('stop_cue', { cueId })
	}

	stopAll() {
		this._remoteClient?.send('stop_all_cues')
	}

	playlistNext(cueId) {
		this._remoteClient?.send('playlistNavigateNext', { cueId })
	}

	playlistPrevious(cueId) {
		this._remoteClient?.send('playlistNavigatePrevious', { cueId })
	}

	pixyControl(payload) {
		const command = payload?.command || 'status'
		const { command: _c, ...params } = payload || {}
		// Prefer plugin contract; legacy pixy_control remains as fallback on older hosts.
		if (this._remoteClient?.sendPluginCommand) {
			this._remoteClient.sendPluginCommand('pixy', command, params)
		} else {
			this._remoteClient?.send('pixy_control', payload)
		}
	}

	handleRemoteMessage(message) {
		const payload = message?.payload || {}
		if (message.type === 'modules-updated' && Array.isArray(payload.modules)) {
			this._modules = payload.modules
			this._refreshCompanionState()
			return
		}
		if (message.type === 'plugin-event' && payload.plugin === 'pixy' && payload.event === 'status') {
			this._pixyStatus = payload.data || {}
			this._setVariableValues()
			this.checkFeedbacks?.('pixy_connected')
			return
		}
		if (message.type === 'cues-updated' && Array.isArray(payload.cues)) {
			this._cues = payload.cues
			this._refreshCompanionState()
			return
		}
		if (message.type === 'pixy-status-updated') {
			this._pixyStatus = payload
			this._setVariableValues()
			this.checkFeedbacks?.('pixy_connected')
			return
		}
		if (message.type === 'playback-time-update') {
			if (Array.isArray(payload.playingCues)) {
				this._playback = {
					playingCues: payload.playingCues,
					totalPlaying: Number(payload.totalPlaying) || payload.playingCues.length,
					cueStates: payload.cueStates || {},
				}
			} else if (typeof payload.cueId === 'string') {
				this._mergePlaybackEvent(payload)
			}
			this._setVariableValues()
			this.checkFeedbacks?.()
			return
		}
		if (message.type === 'cue_status' && typeof payload.cueId === 'string') {
			this._mergePlaybackEvent(payload)
			this._setVariableValues()
			this.checkFeedbacks?.()
		}
	}

	_mergePlaybackEvent(event) {
		const cueStates = { ...this._playback.cueStates }
		const oldState = cueStates[event.cueId] || {}
		const status = event.status || oldState.status || 'playing'
		cueStates[event.cueId] = {
			...oldState,
			status,
			currentTime: Number(event.currentTimeSec ?? event.currentTime ?? oldState.currentTime) || 0,
			totalTime: Number(event.totalDurationSec ?? event.totalTime ?? oldState.totalTime) || 0,
		}
		const playingCues = new Set(this._playback.playingCues)
		if (status === 'stopped' || status === 'idle' || status === 'finished') playingCues.delete(event.cueId)
		else playingCues.add(event.cueId)
		this._playback = { playingCues: [...playingCues], totalPlaying: playingCues.size, cueStates }
	}

	_refreshCompanionState() {
		this.setActionDefinitions(getActionDefinitions(this))
		this.setFeedbackDefinitions(getFeedbackDefinitions({
			getPlaybackStatus: () => this.getPlaybackStatus(),
			getCues: () => this.getCues(),
			getPixyStatus: () => this._pixyStatus,
		}))
		this.setPresetDefinitions(getPresetDefinitions(this))
		const staticVariables = getVariableDefinitions()
		const dynamicVariables = getVariableDefinitionsDynamic(this._cues)
		const cameraVariables = [
			{ variableId: 'pixy_connected', name: 'Pixy bridge connected' },
			{ variableId: 'pixy_pan', name: 'Pixy pan position' },
			{ variableId: 'pixy_tilt', name: 'Pixy tilt position' },
			{ variableId: 'pixy_zoom', name: 'Pixy zoom position' },
		]
		this.setVariableDefinitions([...staticVariables.definitions, ...dynamicVariables.definitions, ...cameraVariables])
		this._setVariableValues()
	}

	_setVariableValues() {
		const staticVariables = getVariableDefinitions()
		const dynamicVariables = getVariableDefinitionsDynamic(this._cues)
		this.setVariableValues({
			...staticVariables.initialValues,
			...dynamicVariables.initialValues,
			...buildVariableValues(this._playback, this._cues),
			pixy_connected: Boolean(this._pixyStatus?.ok),
			pixy_pan: Number(this._pixyStatus?.pan) || 0,
			pixy_tilt: Number(this._pixyStatus?.tilt) || 0,
			pixy_zoom: Number(this._pixyStatus?.zoom) || 100,
		})
	}
}

module.exports = { SoundboardRemoteInstance }
