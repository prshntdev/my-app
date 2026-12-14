'use strict'

const path = require('path')
const fs = require('fs')
const express = require('express')
const wsServer = require('./websocketServer')
const { createModuleLoader } = require('./host/moduleLoader')
const { createThemeStore } = require('./host/themeStore')

const APP_DIR = __dirname
const DATA_DIR = path.join(APP_DIR, 'data')
const MODULES_DIR = path.join(APP_DIR, 'modules')
const DASHBOARD_DIR = path.join(APP_DIR, 'dashboard')
const SHARED_DIR = path.join(APP_DIR, 'shared')
const THEME_DIR = path.join(SHARED_DIR, 'theme')
const PORT = Number(process.env.PORT) || 3333
const HOST = process.env.HOST || '127.0.0.1'
const WS_PORT = Number(process.env.WEBSOCKET_PORT) || 8877
const WS_HOST = process.env.WEBSOCKET_HOST || '127.0.0.1'
const themeStore = createThemeStore(THEME_DIR)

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
}

function hostLog(level, ...args) {
	const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log
	fn('[host]', ...args)
}

function sendModuleHttpResult(res, result) {
	res.status(result.status || 200)
	for (const [name, value] of Object.entries(result.headers || {})) res.setHeader(name, value)
	res.send(result.body)
}

function serveStaticFile(rootDir, relativePath, res) {
	const safe = String(relativePath || '').replace(/\.\./g, '').replace(/^\/+/, '')
	const filePath = path.join(rootDir, ...safe.split('/').filter(Boolean))
	const resolved = path.resolve(filePath)
	const rootResolved = path.resolve(rootDir)
	if (!resolved.startsWith(rootResolved) || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
		return false
	}
	const ext = path.extname(resolved).toLowerCase()
	res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream')
	res.sendFile(resolved)
	return true
}

async function start() {
	const loader = createModuleLoader({ modulesDir: MODULES_DIR, log: hostLog })

	const createContext = (record) => ({
		appDir: APP_DIR,
		moduleDir: record.moduleDir,
		dataDir: DATA_DIR,
		wsServer,
		wsPort: WS_PORT,
		log(level, ...args) {
			hostLog(level, `[${record.manifest.id}]`, ...args)
		},
		broadcast(type, payload) {
			wsServer.broadcast(type, payload)
		},
		emit(event, data) {
			wsServer.broadcast('plugin-event', {
				plugin: record.manifest.id,
				event,
				data: data ?? {},
			})
		},
		getModule: (id) => loader.get(id),
		listModules: () => loader.list(),
	})

	await loader.loadAll(createContext)

	const handlers = {
		...loader.mergeWsHandlers(),
		listModules: () => loader.list(),
		onPluginCommand: async (payload = {}) => {
			const plugin = String(payload.plugin || '').trim()
			const command = String(payload.command || '').trim()
			if (!plugin || !command) throw new Error('plugin and command are required')
			const { plugin: _p, command: _c, ...params } = payload
			return loader.handleCommand(plugin, command, params)
		},
	}

	await wsServer.start(WS_PORT, hostLog, handlers, WS_HOST)
	wsServer.broadcast('modules-updated', { modules: loader.list() })

	const app = express()
	app.use(express.json({ limit: '100mb' }))

	app.use('/shared', express.static(SHARED_DIR))

	app.get('/api/theme', (_req, res) => {
		try {
			res.json({ success: true, theme: themeStore.readTheme() })
		} catch (err) {
			res.status(500).json({ success: false, error: err.message })
		}
	})

	app.put('/api/theme', (req, res) => {
		try {
			const theme = themeStore.writeTheme(req.body || {})
			res.json({ success: true, theme })
		} catch (err) {
			res.status(500).json({ success: false, error: err.message })
		}
	})

	app.get('/api/modules', (_req, res) => {
		res.json({ success: true, modules: loader.list() })
	})

	app.get('/api/modules/:pluginId', (req, res) => {
		const record = loader.get(req.params.pluginId)
		if (!record) return res.status(404).json({ success: false, error: 'Unknown plugin' })
		res.json({
			success: true,
			module: loader.list().find((m) => m.id === req.params.pluginId),
		})
	})

	app.post('/api/:pluginId/command', async (req, res) => {
		try {
			const command = String(req.body?.command || '').trim()
			if (!command) return res.status(400).json({ success: false, error: 'command is required' })
			const { command: _c, ...params } = req.body || {}
			const result = await loader.handleCommand(req.params.pluginId, command, params)
			res.json({ success: true, result })
		} catch (err) {
			res.status(err.status || 500).json({ success: false, error: err.message })
		}
	})

	// Legacy Pixy HTTP paths → pixy module
	app.get('/api/pixy/status', async (_req, res) => {
		try {
			const result = await loader.handleCommand('pixy', 'status', {})
			res.json({ success: true, ...result })
		} catch (err) {
			res.status(502).json({ success: false, error: err.message })
		}
	})
	app.post('/api/pixy/control', async (req, res) => {
		try {
			const body = req.body || {}
			const command = String(body.command || 'status')
			const { command: _c, ...params } = body
			const result = await loader.handleCommand('pixy', command, params)
			res.json({ success: true, ...result })
		} catch (err) {
			res.status(502).json({ success: false, error: err.message })
		}
	})

	app.use('/apps/:pluginId', async (req, res, next) => {
		const pluginId = req.params.pluginId
		const record = loader.get(pluginId)
		if (!record) return res.status(404).json({ success: false, error: `Unknown app: ${pluginId}` })

		const rest = req.path === '/' ? '' : req.path
		const relative = rest.replace(/^\/+/, '')
		const isApi = relative.toLowerCase().startsWith('api/') || relative.toLowerCase() === 'api'

		if (isApi && typeof record.impl.handleHttp === 'function') {
			try {
				const result = await record.impl.handleHttp({
					method: req.method,
					originalUrl: req.originalUrl,
					path: '/' + relative,
					body: req.body,
				})
				return sendModuleHttpResult(res, result)
			} catch (err) {
				hostLog('error', `HTTP error in ${pluginId}:`, err)
				return res.status(500).json({ success: false, error: err.message || 'Internal error' })
			}
		}

		const uiRoot = path.join(record.moduleDir, 'ui')
		if (!fs.existsSync(uiRoot)) return res.status(404).json({ success: false, error: 'App has no UI' })

		if (req.method === 'GET' && (relative === '' || relative === 'index.html')) {
			const indexPath = path.join(uiRoot, 'index.html')
			if (!fs.existsSync(indexPath)) return res.status(404).json({ success: false, error: 'UI missing' })
			let html = fs.readFileSync(indexPath, 'utf8')
			const base = `/apps/${pluginId}`
			const themeLinks =
				'<link rel="stylesheet" href="/shared/theme/design-language.css">' +
				'<link rel="stylesheet" href="/shared/theme/theme.generated.css">'
			if (!/\/shared\/theme\/design-language\.css/.test(html)) {
				html = html.replace(/<\/head>/i, `${themeLinks}</head>`)
			}
			html = html.replace(
				/<head>/i,
				`<head><script>
window.__BASE_URL__ = ${JSON.stringify(base)};
window.__PLUGIN_ID__ = ${JSON.stringify(pluginId)};
(function(){
 var f = window.fetch;
 var base = window.__BASE_URL__.replace(/\\/?$/, '');
 var pluginId = window.__PLUGIN_ID__;
 window.fetch = function(u, o) {
   if (base && typeof u === 'string' && u.startsWith('/') && u.indexOf(base) !== 0) {
     // Keep host-level routes absolute (modules list, plugin commands, legacy pixy)
     var hostApi = u.indexOf('/api/modules') === 0
       || u.indexOf('/api/theme') === 0
       || u.indexOf('/shared/') === 0
       || /^\\/api\\/[A-Za-z0-9_-]+\\/command(?:\\/|\\?|$)/.test(u)
       || u.indexOf('/api/pixy/') === 0;
     if (!hostApi && (u.indexOf('/api/') === 0 || u === '/api')) u = base + u;
   }
   return f.call(this, u, o);
 };
})();
</script>`
			)
			res.setHeader('Content-Type', 'text/html; charset=utf-8')
			return res.send(html)
		}

		if (req.method === 'GET' && serveStaticFile(uiRoot, relative, res)) return
		return next()
	})

	app.get('/', (_req, res) => {
		const indexPath = path.join(DASHBOARD_DIR, 'index.html')
		if (!fs.existsSync(indexPath)) return res.status(500).send('Dashboard missing')
		res.sendFile(indexPath)
	})

	app.use('/dashboard', express.static(DASHBOARD_DIR))

	app.use((req, res) => {
		res.status(404).json({ success: false, error: 'Not found', path: req.path })
	})

	const server = app.listen(PORT, HOST, () => {
		console.log(`Host ready at http://${HOST}:${PORT}`)
		console.log(`Dashboard: http://${HOST}:${PORT}/`)
		console.log(`WebSocket (Companion) at ws://${WS_HOST}:${WS_PORT}`)
		console.log(`Loaded modules: ${loader.list().map((m) => m.id).join(', ') || '(none)'}`)
	})

	let closing = false
	const shutdown = async () => {
		if (closing) return
		closing = true
		await wsServer.stop()
		await loader.stopAll()
		server.close(() => process.exit(0))
		setTimeout(() => process.exit(1), 5000).unref()
	}
	process.once('SIGINT', shutdown)
	process.once('SIGTERM', shutdown)
}

start().catch((err) => {
	console.error('Failed to start host:', err)
	process.exitCode = 1
})
