'use strict'

/**
 * Adapter that implements the acCompaniment-NODE WebSocketManager interface
 * so CueManager can call broadcastCuesUpdate, broadcastCueStatus, etc.
 * Forwards to our websocketServer and resolves cue file paths for API URLs.
 */
function createWsAdapter(wsServer, options = {}) {
	const { audioFileManager, baseUrl = '' } = options

	async function resolveCueFilePaths(cues) {
		if (!audioFileManager || !Array.isArray(cues)) return cues
		const path = require('path')
		const resolved = await Promise.all(
			cues.map(async (cue) => {
				const resolvedCue = { ...cue }
				const needsResolveSingle = cue.type === 'single_file' && (cue.audioFileId || cue.relativePath) && (!cue.filePath || !cue.filePath.startsWith('api/audio/serve/'))
				if (needsResolveSingle) {
					try {
						const audioFile = cue.audioFileId
							? await audioFileManager.loadAudioFileMetadata(cue.audioFileId)
							: await audioFileManager.getAudioFileByPath(cue.relativePath)
						if (audioFile) {
							resolvedCue.filePath = `${baseUrl}api/audio/serve/${audioFile.id}`.replace(/\/+/g, '/')
							if (!resolvedCue.relativePath && audioFile.relativePath)
								resolvedCue.relativePath = audioFile.relativePath
						}
					} catch (err) {
						// leave filePath as-is
					}
				}
				if (cue.type === 'playlist' && cue.playlistItems) {
					resolvedCue.playlistItems = await Promise.all(
						cue.playlistItems.map(async (item) => {
							const resolvedItem = { ...item }
							const needsResolveItem = (resolvedItem.audioFileId || resolvedItem.relativePath) && (!resolvedItem.filePath || !resolvedItem.filePath.startsWith('api/audio/serve/'))
							if (needsResolveItem) {
								try {
									const audioFile = resolvedItem.audioFileId
										? await audioFileManager.loadAudioFileMetadata(resolvedItem.audioFileId)
										: await audioFileManager.getAudioFileByPath(resolvedItem.relativePath)
									if (audioFile) {
										resolvedItem.filePath = `${baseUrl}api/audio/serve/${audioFile.id}`.replace(/\/+/g, '/')
									}
								} catch (err) {}
							}
							return resolvedItem
						})
					)
				}
				return resolvedCue
			})
		)
		return resolved
	}

	return {
		setCueManager() {},
		setAppConfigManager() {},
		setAudioFileManager() {},
		resolveCueFilePaths,
		broadcast(type, payload) {
			wsServer.broadcast(type, payload)
		},
		async broadcastCuesUpdate(cues) {
			const resolved = await resolveCueFilePaths(cues)
			wsServer.broadcastCuesListUpdate(resolved)
		},
		broadcastCueStatus(cueId, status, additionalData = {}) {
			wsServer.broadcastCueStatus(cueId, status, additionalData)
		},
		broadcastCueUpdate(cueId, updates) {
			// CueManager calls this then broadcastCuesUpdate; we only need to refresh cues
			// Caller should call broadcastCuesUpdate(getCues()) after update - so no-op or we need getCues ref
			// NODE CueManager does: broadcastCueUpdate(cueId, updates); await broadcastCuesUpdate(this.getCues());
			// So we don't need to do anything here.
		},
		broadcastConfigUpdate(config) {
			wsServer.broadcastConfigUpdate(config)
		},
		broadcastWorkspaceUpdate(workspace) {
			wsServer.broadcastWorkspaceUpdate(workspace)
		},
	}
}

module.exports = { createWsAdapter }
