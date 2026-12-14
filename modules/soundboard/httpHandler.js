'use strict'

const fs = require('fs')
const path = require('path')

const GUI_DIR = path.join(__dirname, 'ui')

// Chunked uploads: fileId -> { chunks: Map(index, Buffer), total, name, lastActivity }
const chunkedUploads = new Map()
const CHUNKED_EXPIRE_MS = 10 * 60 * 1000
function pruneChunkedUploads() {
	const now = Date.now()
	for (const [fileId, state] of chunkedUploads.entries()) {
		if (now - state.lastActivity > CHUNKED_EXPIRE_MS) chunkedUploads.delete(fileId)
	}
}

const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'application/javascript',
	'.css': 'text/css',
	'.json': 'application/json',
	'.ico': 'image/x-icon',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.woff2': 'font/woff2',
	'.woff': 'font/woff',
	'.mp3': 'audio/mpeg',
	'.m4a': 'audio/mp4',
	'.wav': 'audio/wav',
	'.ogg': 'audio/ogg',
	'.aac': 'audio/aac',
	'.flac': 'audio/flac',
}

function getRelativePath(requestPath, baseUrl) {
	let p = (requestPath || '/').replace(/^\//, '').trim()
	const base = (baseUrl || '/').replace(/\/+$/, '').replace(/^\//, '')
	if (base && p.startsWith(base + '/')) p = p.slice(base.length).replace(/^\//, '')
	else if (base && p === base) p = ''
	if (p.includes('/api/')) p = p.slice(p.indexOf('/api/') + 1)
	if (p.includes('/assets/')) p = p.slice(p.indexOf('/assets/') + 1)
	return p.replace(/^\/+/, '') || ''
}

function getQuery(request) {
	const q = request.query || {}
	if (Object.keys(q).length > 0) return q
	const urlStr = (request.originalUrl || request.path || '') + ''
	const qMark = urlStr.indexOf('?')
	if (qMark === -1) return q
	const out = {}
	for (const part of urlStr.slice(qMark + 1).split('&')) {
		const eq = part.indexOf('=')
		if (eq === -1) continue
		out[decodeURIComponent(part.slice(0, eq).trim())] = decodeURIComponent(part.slice(eq + 1).trim())
	}
	return out
}

function parseBody(body) {
	if (body === undefined || body === null) return {}
	if (typeof body === 'string') {
		if (!body.trim()) return {}
		try {
			const o = JSON.parse(body)
			return o && typeof o === 'object' ? o : {}
		} catch {
			return {}
		}
	}
	if (typeof body === 'object' && body !== null && typeof body.toString === 'function') {
		const s = body.toString('utf8').trim()
		if (!s) return {}
		try {
			const o = JSON.parse(s)
			return o && typeof o === 'object' ? o : {}
		} catch {
			return {}
		}
	}
	return typeof body === 'object' && body !== null ? body : {}
}

function jsonResponse(body, status = 200) {
	return {
		status,
		headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
		body: JSON.stringify(body),
	}
}

async function handleHttpRequest(request, baseUrl, instance) {
	const method = (request.method || 'GET').toUpperCase()
	const rawPath =
		request.originalUrl && request.originalUrl.includes('instance/')
			? request.originalUrl
			: request.path || request.originalUrl || '/'
	let pathname = getRelativePath(rawPath, baseUrl).replace(/\?.*$/, '').replace(/^\/+|\/+$/g, '') || ''
	const normalizedPath = pathname.toLowerCase()

	// —— API: cues ——
	if (method === 'GET' && (normalizedPath === 'api/cues' || normalizedPath === 'api/cues/')) {
		const cues = instance.getCues()
		return jsonResponse({ success: true, cues })
	}
	if (method === 'GET' && normalizedPath.startsWith('api/cues/') && normalizedPath !== 'api/cues/stop-all') {
		const id = pathname.replace(/^api\/cues\/?/i, '').replace(/\/.*$/, '')
		if (id) {
			const cue = instance._cueManager.getCue(id)
			if (cue) return jsonResponse({ success: true, cue })
			return jsonResponse({ success: false, error: 'Cue not found' }, 404)
		}
	}
	if (method === 'POST' && (normalizedPath === 'api/cues' || normalizedPath === 'api/cues/')) {
		const body = parseBody(request.body)
		try {
			const result = await instance._cueManager.createCue(body)
			if (result.success && instance.refreshCompanionState) instance.refreshCompanionState()
			return jsonResponse(result.success ? { success: true, cue: result.cue } : { success: false, error: result.error }, result.success ? 201 : 400)
		} catch (e) {
			return jsonResponse({ success: false, error: (e && e.message) || 'Error' }, 500)
		}
	}
	if (method === 'PUT' && normalizedPath.startsWith('api/cues/')) {
		const id = pathname.replace(/^api\/cues\/?/i, '').replace(/\/.*$/, '')
		if (id) {
			const body = parseBody(request.body)
			try {
				const result = await instance._cueManager.updateCue(id, body)
				if (result.success && instance.refreshCompanionState) instance.refreshCompanionState()
				return jsonResponse(result.success ? { success: true, cue: result.cue } : { success: false, error: result.error }, result.success ? 200 : 400)
			} catch (e) {
				return jsonResponse({ success: false, error: (e && e.message) || 'Error' }, 500)
			}
		}
	}
	if (method === 'DELETE' && normalizedPath.startsWith('api/cues/')) {
		const id = pathname.replace(/^api\/cues\/?/i, '').replace(/\/.*$/, '')
		if (id) {
			try {
				const result = await (typeof instance._deleteCueWithAudioCleanup === 'function' ? instance._deleteCueWithAudioCleanup(id) : instance._cueManager.deleteCue(id))
				return jsonResponse(result.success ? { success: true } : { success: false, error: result.error }, result.success ? 200 : 400)
			} catch (e) {
				return jsonResponse({ success: false, error: (e && e.message) || 'Error' }, 500)
			}
		}
	}
	if (method === 'POST' && normalizedPath.match(/^api\/cues\/[^/]+\/trigger\/?$/)) {
		const id = pathname.replace(/^api\/cues\/?/i, '').replace(/\/trigger.*$/i, '')
		if (id) {
			try {
				const result = await instance._cueManager.triggerCue(id)
				return jsonResponse(result.success ? { success: true } : { success: false, error: result.error }, result.success ? 200 : 400)
			} catch (e) {
				return jsonResponse({ success: false, error: (e && e.message) || 'Error' }, 500)
			}
		}
	}
	if (method === 'POST' && normalizedPath.match(/^api\/cues\/[^/]+\/stop\/?$/)) {
		const id = pathname.replace(/^api\/cues\/?/i, '').replace(/\/stop.*$/i, '')
		if (id) {
			try {
				const result = await instance._cueManager.stopCue(id)
				return jsonResponse(result.success ? { success: true } : { success: false, error: result.error }, result.success ? 200 : 400)
			} catch (e) {
				return jsonResponse({ success: false, error: (e && e.message) || 'Error' }, 500)
			}
		}
	}
	if (method === 'POST' && (normalizedPath === 'api/cues/stop-all' || normalizedPath === 'api/cues/stop-all/')) {
		try {
			const result = await instance._cueManager.stopAllCues()
			return jsonResponse(result.success ? { success: true, stoppedCount: (result.results || []).length } : { success: false, error: result.error }, 200)
		} catch (e) {
			return jsonResponse({ success: false, error: (e && e.message) || 'Error' }, 500)
		}
	}
	if (method === 'GET' && (normalizedPath === 'api/cues/status/playback' || normalizedPath === 'api/cues/status/playback/')) {
		const status = instance.getPlaybackStatus()
		return jsonResponse({ success: true, status })
	}

	// —— API: config ——
	if (method === 'GET' && (normalizedPath === 'api/config' || normalizedPath === 'api/config/')) {
		const config = instance._appConfigManager.getConfig()
		return jsonResponse({
			success: true,
			config: {
				...config,
				baseUrl: baseUrl || '/',
				websocketPort: instance._lastConfig.websocketPort || 0,
			},
		})
	}
	if (method === 'PUT' && (normalizedPath === 'api/config' || normalizedPath === 'api/config/')) {
		const body = parseBody(request.body)
		try {
			const result = await instance._appConfigManager.updateConfig(body)
			return jsonResponse(result.success ? { success: true, config: result.config } : { success: false, error: result.error }, result.success ? 200 : 400)
		} catch (e) {
			return jsonResponse({ success: false, error: (e && e.message) || 'Error' }, 500)
		}
	}

	// —— API: audio serve ——
	if (method === 'GET' && normalizedPath.startsWith('api/audio/serve/')) {
		const id = pathname.replace(/^api\/audio\/serve\/?/i, '')
		if (!id) return jsonResponse({ success: false, error: 'Missing id' }, 400)
		try {
			const audioFile = await instance._audioFileManager.loadAudioFileMetadata(id)
			if (!audioFile || !audioFile.path) return jsonResponse({ success: false, error: 'Not found' }, 404)
			const fs = require('fs')
			const fsPromises = require('fs').promises
			const exists = await fsPromises.access(audioFile.path).then(() => true).catch(() => false)
			if (!exists) return jsonResponse({ success: false, error: 'File not found' }, 404)
			const ext = path.extname(audioFile.path).toLowerCase()
			const contentType = MIME[ext] || 'application/octet-stream'
			const body = fs.readFileSync(audioFile.path)
			return { status: 200, headers: { 'Content-Type': contentType, 'Cache-Control': 'private' }, body }
		} catch (e) {
			return jsonResponse({ success: false, error: (e && e.message) || 'Error' }, 500)
		}
	}

	// —— API: audio upload (full JSON base64 or chunked) ——
	if (method === 'POST' && (normalizedPath === 'api/audio/upload' || normalizedPath === 'api/audio/upload/')) {
		if (!instance._pathManager.diskAvailable) {
			return jsonResponse({ success: false, error: 'Storage unavailable (filesystem restricted). Cues work in session-only mode.' }, 503)
		}
		// Prefer request.body (Companion API); fallback for hosts that put raw body elsewhere
		const bodySource = request.body ?? request.rawBody ?? request.payload
		const body = parseBody(bodySource)
		const name = body.name || body.fileName || 'upload'
		const fileId = body.fileId && /^[a-zA-Z0-9_-]+$/.test(String(body.fileId)) ? String(body.fileId) : null
		const indexNum = Number(body.index)
		const totalNum = Number(body.total)
		const isChunked = fileId != null && body.chunk != null && !isNaN(indexNum) && !isNaN(totalNum) && totalNum > 0 && totalNum <= 1000

		if (isChunked) {
			pruneChunkedUploads()
			try {
				let state = chunkedUploads.get(fileId)
				if (!state) {
					state = { chunks: new Map(), total: totalNum, name, lastActivity: Date.now() }
					chunkedUploads.set(fileId, state)
				}
				state.lastActivity = Date.now()
				state.chunks.set(indexNum, Buffer.from(body.chunk, 'base64'))
				if (state.chunks.size !== state.total) {
					return jsonResponse({ success: true, chunkReceived: true, index: indexNum })
				}
				chunkedUploads.delete(fileId)
				const buf = Buffer.concat(Array.from({ length: state.total }, (_, i) => state.chunks.get(i)))
				const ext = path.extname(state.name) || '.mp3'
				const safeName = (path.basename(state.name) || 'upload').replace(/\.\./g, '').replace(/[/\\]/g, '') || 'upload'
				const baseName = safeName.endsWith(ext) ? safeName : (safeName.replace(/\.[^.]+$/, '') || 'upload') + ext
				const targetPath = path.join(instance._pathManager.tempDir, baseName)
				const fsExtra = require('fs-extra')
				await fsExtra.ensureDir(instance._pathManager.tempDir)
				await fsExtra.writeFile(targetPath, buf)
				const result = await instance._audioFileManager.importAudioFile(targetPath, { name: baseName })
				await fsExtra.remove(targetPath).catch(() => {})
				return jsonResponse(result.success ? { success: true, audioFile: result.audioFile } : { success: false, error: result.error }, result.success ? 200 : 400)
			} catch (e) {
				if (fileId) chunkedUploads.delete(fileId)
				return jsonResponse({ success: false, error: (e && e.message) || 'Error' }, 500)
			}
		}

		const content = body.content || body.data
		if (!content) return jsonResponse({ success: false, error: 'Missing content (base64)' }, 400)
		try {
			const buf = Buffer.from(content, 'base64')
			const ext = path.extname(name) || '.mp3'
			const safeName = (path.basename(name) || 'upload').replace(/\.\./g, '').replace(/[/\\]/g, '') || 'upload'
			const baseName = safeName.endsWith(ext) ? safeName : (safeName.replace(/\.[^.]+$/, '') || 'upload') + ext
			const targetPath = path.join(instance._pathManager.tempDir, baseName)
			const fsExtra = require('fs-extra')
			await fsExtra.ensureDir(instance._pathManager.audioDir)
			await fsExtra.ensureDir(instance._pathManager.tempDir)
			await fsExtra.writeFile(targetPath, buf)
			const result = await instance._audioFileManager.importAudioFile(targetPath, { name: baseName })
			await fsExtra.remove(targetPath).catch(() => {})
			return jsonResponse(result.success ? { success: true, audioFile: result.audioFile } : { success: false, error: result.error }, result.success ? 200 : 400)
		} catch (e) {
			await fsExtra.remove(targetPath).catch(() => {})
			return jsonResponse({ success: false, error: (e && e.message) || 'Error' }, 500)
		}
	}

	// —— API: clear all audio files ——
	if (method === 'POST' && (normalizedPath === 'api/audio/clear-all' || normalizedPath === 'api/audio/clear-all/')) {
		if (!instance._pathManager.diskAvailable) {
			return jsonResponse({ success: false, error: 'Storage unavailable.' }, 503)
		}
		try {
			const fsExtra = require('fs-extra')
			const pm = instance._pathManager
			let deleted = 0
			for (const sub of ['imported', 'user']) {
				const dir = path.join(pm.audioDir, sub)
				if (await fsExtra.pathExists(dir)) {
					const entries = await fsExtra.readdir(dir, { withFileTypes: true })
					for (const e of entries) {
						if (e.isFile()) {
							await fsExtra.remove(path.join(dir, e.name)).catch(() => {})
							deleted++
						}
					}
				}
			}
			const metaDir = path.join(pm.audioDir, 'metadata')
			if (await fsExtra.pathExists(metaDir)) {
				const entries = await fsExtra.readdir(metaDir, { withFileTypes: true })
				for (const e of entries) {
					if (e.isFile()) {
						await fsExtra.remove(path.join(metaDir, e.name)).catch(() => {})
						deleted++
					}
				}
			}
			return jsonResponse({ success: true, deleted })
		} catch (e) {
			return jsonResponse({ success: false, error: (e && e.message) || 'Error' }, 500)
		}
	}

	// —— API: export workspace (cues + all audio) as zip ——
	if (method === 'GET' && (normalizedPath === 'api/export' || normalizedPath === 'api/export/')) {
		if (!instance._pathManager.diskAvailable) {
			return jsonResponse({ success: false, error: 'Storage unavailable.' }, 503)
		}
		try {
			const archiver = require('archiver')
			const fsExtra = require('fs-extra')
			const cues = instance._cueManager ? instance._cueManager.getCues() : []
			const pm = instance._pathManager
			const archive = archiver('zip', { zlib: { level: 6 } })
			const chunks = []
			archive.on('data', (chunk) => chunks.push(chunk))
			const endPromise = new Promise((resolve, reject) => {
				archive.on('error', reject)
				archive.on('end', () => resolve())
			})
			archive.append(JSON.stringify({ cues }, null, 2), { name: 'cues.json' })
			for (const sub of ['imported', 'user']) {
				const dir = path.join(pm.audioDir, sub)
				if (await fsExtra.pathExists(dir)) {
					const entries = await fsExtra.readdir(dir, { withFileTypes: true })
					for (const e of entries) {
						if (e.isFile()) {
							const fp = path.join(dir, e.name)
							archive.file(fp, { name: path.join('audio', sub, e.name) })
						}
					}
				}
			}
			await archive.finalize()
			await endPromise
			const body = Buffer.concat(chunks)
			return {
				status: 200,
				headers: {
					'Content-Type': 'application/zip',
					'Content-Disposition': 'attachment; filename="akompaniament-export.zip"',
					'Content-Length': String(body.length),
				},
				body,
			}
		} catch (e) {
			return jsonResponse({ success: false, error: (e && e.message) || 'Error' }, 500)
		}
	}

	// —— API: audio devices (stub for GUI) ——
	if (method === 'GET' && (normalizedPath === 'api/audio/devices' || normalizedPath === 'api/audio/devices/')) {
		return jsonResponse({ success: true, devices: [] })
	}

	// —— GUI: index (main GUI served by Companion at /instance/<id>/)
	if (method === 'GET' && (pathname === '' || pathname === 'index.html')) {
		const indexPath = path.join(GUI_DIR, 'index.html')
		if (!fs.existsSync(indexPath)) {
			return jsonResponse({ error: 'Soundboard frontend is missing.' }, 404)
		}
		let html = fs.readFileSync(indexPath, 'utf8')
		const base = (baseUrl || '/').replace(/\/+$/, '') || '/'
		html = html.replace(
			/<head>/i,
			`<head><script>
window.__BASE_URL__ = ${JSON.stringify(base)};
(function(){
 var f = window.fetch;
 var base = window.__BASE_URL__.replace(/\\/?$/, '');
 window.fetch = function(u, o) {
   if (base && typeof u === 'string' && u.startsWith('/') && u.indexOf(base) !== 0) u = base + u;
   return f.call(this, u, o);
 };
})();
</script>`
		)
		return { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' }, body: html }
	}

	// —— GUI: static files ——
	if (method === 'GET' && !normalizedPath.startsWith('api/')) {
		let decoded = pathname
		try {
			decoded = decodeURIComponent(pathname)
		} catch (_) {}
		const safe = decoded.replace(/\.\./g, '').replace(/\/+/g, '/').replace(/^\//, '')
		if (!safe.includes('..')) {
			const filePath = path.join(GUI_DIR, ...safe.split('/'))
			const resolved = path.resolve(filePath)
			const guiResolved = path.resolve(GUI_DIR)
			if (resolved.startsWith(guiResolved) && fs.existsSync(filePath)) {
				const stat = fs.statSync(filePath)
				if (stat.isFile()) {
					const ext = path.extname(filePath)
					const contentType = MIME[ext] || 'application/octet-stream'
					const body = ['.html', '.js', '.css', '.json', '.svg'].includes(ext)
						? fs.readFileSync(filePath, 'utf8')
						: fs.readFileSync(filePath)
					return { status: 200, headers: { 'Content-Type': contentType }, body }
				}
			}
		}
	}

	return jsonResponse({ error: 'Not found', path: pathname }, 404)
}

module.exports = { handleHttpRequest }
