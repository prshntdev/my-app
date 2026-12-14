'use strict'

const path = require('path')
const { handleHttpRequest } = require('./httpHandler')
const { createWsAdapter } = require('../../wsAdapter')

const PathManager = require('./backend/pathManager')
const AppConfigManager = require('./backend/appConfigManager')
const AudioFileManager = require('./backend/audioFileManager')
const CueDataManager = require('./backend/cueDataManager')
const CueManager = require('./backend/cueManager')

const BASE_URL = '/apps/soundboard'

let state = null

function createInstance(pathManager, appConfigManager, audioFileManager, cueDataManager, cueManager, adapter, wsPort) {
	return {
		_dataDir: pathManager.dataDir,
		_pathManager: pathManager,
		_appConfigManager: appConfigManager,
		_audioFileManager: audioFileManager,
		_cueDataManager: cueDataManager,
		_cueManager: cueManager,
		_wsAdapter: adapter,
		_lastConfig: { websocketPort: wsPort, audioOutput: 'client' },
		log(level, ...args) {
			const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log
			fn('[soundboard]', ...args)
		},
		getCues() {
			return cueManager.getCues()
		},
		getPlaybackStatus() {
			return cueManager.getPlaybackStatus()
		},
		refreshCompanionState() {},
		async _deleteCueWithAudioCleanup(cueId) {
			const result = await cueManager.deleteCue(cueId)
			if (result.success && result.cue) {
				const ids = new Set()
				if (result.cue.type === 'single_file' && result.cue.audioFileId) ids.add(result.cue.audioFileId)
				if (result.cue.type === 'playlist') {
					for (const item of result.cue.playlistItems || []) if (item.audioFileId) ids.add(item.audioFileId)
				}
				const remaining = new Set()
				for (const cue of cueManager.getCues()) {
					if (cue.type === 'single_file' && cue.audioFileId) remaining.add(cue.audioFileId)
					if (cue.type === 'playlist') for (const item of cue.playlistItems || []) if (item.audioFileId) remaining.add(item.audioFileId)
				}
				for (const id of ids) if (!remaining.has(id)) await audioFileManager.deleteAudioFile(id).catch(() => {})
			}
			return result
		},
	}
}

async function start(ctx) {
	const dataDir = ctx.dataDir
	const wsServer = ctx.wsServer
	const wsPort = ctx.wsPort || 8877

	const pathManager = new PathManager(dataDir)
	pathManager.diskAvailable = true
	await pathManager.ensureDirectories()

	const appConfigManager = new AppConfigManager(pathManager)
	await appConfigManager.loadConfig()
	const audioFileManager = new AudioFileManager(pathManager)
	const cueDataManager = new CueDataManager(pathManager)
	await cueDataManager.ensureDirectories()
	const adapter = createWsAdapter(wsServer, { audioFileManager, baseUrl: `${BASE_URL}/` })
	const cueManager = new CueManager(audioFileManager, cueDataManager, adapter)
	cueManager.setConfig(appConfigManager.getConfig())
	await cueManager.initialize()

	const instance = createInstance(pathManager, appConfigManager, audioFileManager, cueDataManager, cueManager, adapter, wsPort)
	appConfigManager.addChangeListener((config) => {
		const previous = cueManager.getConfig() || {}
		const audioKeys = ['audioOutputDeviceId', 'audioOutputChannelCount', 'audioSampleRate', 'audioBufferSize']
		const needsAudioUpdate = audioKeys.some((key) => previous[key] !== config[key])
		cueManager.setConfig(config)
		if (needsAudioUpdate) cueManager.applyAudioEngineConfig().catch((err) => instance.log('warn', `Audio settings: ${err.message}`))
		adapter.broadcastConfigUpdate(config)
	})

	state = { instance, pathManager, appConfigManager, audioFileManager, cueDataManager, cueManager, adapter, ctx }
	ctx.log('info', 'Soundboard module started')
}

async function stop() {
	if (!state) return
	await state.cueManager.cleanup()
	state = null
}

async function handleCommand(command, params = {}) {
	if (!state) throw new Error('Soundboard is not running')
	const { cueManager, adapter, appConfigManager } = state

	switch (command) {
		case 'listCues':
			return { cues: await adapter.resolveCueFilePaths(cueManager.getCues()) }
		case 'getPlayback':
			return cueManager.getPlaybackStatus()
		case 'trigger':
			return cueManager.triggerCue(params.cueId)
		case 'stopCue':
			return cueManager.stopCue(params.cueId)
		case 'stopAll':
			return cueManager.stopAllCues()
		case 'playlistNext':
			return cueManager.navigatePlaylist(params.cueId, 'next')
		case 'playlistPrevious':
			return cueManager.navigatePlaylist(params.cueId, 'previous')
		case 'playlistJump':
			return cueManager.jumpToPlaylistItem(params.cueId, params.index)
		case 'getConfig':
			return { ...appConfigManager.getConfig(), audioOutput: 'client' }
		case 'saveConfig':
			return appConfigManager.updateConfig(params.config || params)
		default:
			throw new Error(`Unknown soundboard command: ${command}`)
	}
}

function getWsHandlers() {
	if (!state) return {}
	const { cueManager, adapter, appConfigManager, instance } = state
	return {
		getCues: async () => adapter.resolveCueFilePaths(cueManager.getCues()),
		getPlaybackState: () => cueManager.getPlaybackStatus(),
		onTrigger: (cueId) => cueManager.triggerCue(cueId).catch((err) => instance.log('error', err.message)),
		onStopCue: (cueId) => cueManager.stopCue(cueId).catch((err) => instance.log('error', err.message)),
		onStopAll: () => cueManager.stopAllCues().catch((err) => instance.log('error', err.message)),
		onPlaylistNext: (cueId) => cueManager.navigatePlaylist(cueId, 'next').catch((err) => instance.log('error', err.message)),
		onPlaylistPrevious: (cueId) => cueManager.navigatePlaylist(cueId, 'previous').catch((err) => instance.log('error', err.message)),
		onPlaylistJumpToItem: (cueId, index) => cueManager.jumpToPlaylistItem(cueId, index).catch((err) => instance.log('error', err.message)),
		saveAppConfig: (config) => appConfigManager.updateConfig(config),
		getAppConfig: () => ({ ...appConfigManager.getConfig(), audioOutput: 'client' }),
	}
}

async function handleHttp(request) {
	if (!state) return { status: 503, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ success: false, error: 'Soundboard not running' }) }
	return handleHttpRequest(request, BASE_URL, state.instance)
}

function getStatus() {
	if (!state) return { ok: false, error: 'not started' }
	return { ok: true, cues: state.cueManager.getCues().length }
}

module.exports = {
	start,
	stop,
	handleCommand,
	getWsHandlers,
	handleHttp,
	getStatus,
	BASE_URL,
}
