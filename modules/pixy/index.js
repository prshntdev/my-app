'use strict'

const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')
const pixyBridge = require('./pixyBridge')
const { discoverPixyDevices } = require('./discover')

let child = null
let ctxRef = null
let selectedCamera = Number(process.env.PIXY_CAMERA) || 0
let bridgeRunning = false
let lastDiscover = null

function configPath(moduleDir) {
	return path.join(moduleDir, 'selected-camera.json')
}

function loadSelection(moduleDir) {
	try {
		const p = configPath(moduleDir)
		if (!fs.existsSync(p)) return
		const data = JSON.parse(fs.readFileSync(p, 'utf8'))
		if (Number.isFinite(Number(data.cameraIndex))) selectedCamera = Number(data.cameraIndex)
	} catch (_) {}
}

function saveSelection(moduleDir) {
	try {
		fs.writeFileSync(configPath(moduleDir), JSON.stringify({ cameraIndex: selectedCamera }, null, 2))
	} catch (_) {}
}

function resolvePython(moduleDir) {
	const venvPython = path.join(moduleDir, '.venv', 'Scripts', 'python.exe')
	const rootVenvPython = path.join(path.resolve(moduleDir, '..', '..'), '.venv', 'Scripts', 'python.exe')
	if (fs.existsSync(venvPython)) return venvPython
	if (fs.existsSync(rootVenvPython)) return rootVenvPython
	return process.env.PYTHON || 'python'
}

function stopBridgeProcess() {
	if (!child) {
		bridgeRunning = false
		return { ok: true, stopped: true, message: 'Bridge was not running' }
	}
	try {
		child.kill()
	} catch (_) {}
	child = null
	bridgeRunning = false
	return { ok: true, stopped: true, message: 'Pixy bridge stopped' }
}

function startBridgeProcess(moduleDir, cameraIndex = selectedCamera) {
	stopBridgeProcess()
	const pythonScript = path.join(moduleDir, 'pixy_bridge.py')
	const python = resolvePython(moduleDir)
	const cam = String(Number.isFinite(Number(cameraIndex)) ? Number(cameraIndex) : 0)
	selectedCamera = Number(cam)
	saveSelection(moduleDir)
	console.log(`[pixy] Starting bridge with ${python} --camera ${cam}`)
	const proc = spawn(
		python,
		[pythonScript, '--port', process.env.PIXY_PORT || '8765', '--camera', cam],
		{
			cwd: moduleDir,
			windowsHide: true,
			stdio: ['ignore', 'ignore', 'pipe'],
		}
	)
	proc.stderr?.on('data', (buf) => {
		const text = String(buf || '').trim()
		if (text) console.warn(`[pixy] ${text}`)
	})
	proc.on('error', (err) => {
		bridgeRunning = false
		console.warn(`[pixy] Could not start bridge: ${err.message}`)
	})
	proc.on('exit', (code) => {
		bridgeRunning = false
		child = null
		if (code && code !== 0) console.warn(`[pixy] Bridge stopped with exit code ${code}`)
	})
	proc.unref()
	child = proc
	bridgeRunning = true
	return {
		ok: true,
		started: true,
		cameraIndex: selectedCamera,
		message: `Pixy bridge started on camera index ${selectedCamera}`,
	}
}

async function enrichStatus(base = {}) {
	const discovery = lastDiscover || (await discoverPixyDevices().catch(() => null))
	if (discovery) lastDiscover = discovery
	return {
		...base,
		bridgeRunning,
		cameraIndex: selectedCamera,
		discovery,
	}
}

async function start(ctx) {
	ctxRef = ctx
	loadSelection(ctx.moduleDir)
	lastDiscover = await discoverPixyDevices().catch((err) => ({ ok: false, error: err.message, cameras: [], usbDevices: [] }))

	// Prefer first Pixy-named camera when no saved selection / env override
	if (process.env.PIXY_CAMERA == null && !fs.existsSync(configPath(ctx.moduleDir))) {
		const preferred = (lastDiscover.cameras || []).find((c) => c.isPixy)
		if (preferred && Number.isFinite(Number(preferred.suggestedIndex))) {
			selectedCamera = Number(preferred.suggestedIndex)
		}
	}

	if (process.env.PIXY_AUTOSTART !== '0') {
		startBridgeProcess(ctx.moduleDir, selectedCamera)
	}
	ctx.log('info', `Pixy module started (camera index ${selectedCamera})`)
}

async function stop() {
	stopBridgeProcess()
	ctxRef = null
}

async function handleCommand(command, params = {}) {
	switch (command) {
		case 'listDevices':
		case 'discover': {
			lastDiscover = await discoverPixyDevices()
			return {
				ok: true,
				cameraIndex: selectedCamera,
				bridgeRunning,
				...lastDiscover,
			}
		}
		case 'selectCamera':
		case 'selectDevice': {
			const index = Number(params.cameraIndex ?? params.index ?? params.camera)
			if (!Number.isFinite(index) || index < 0) throw new Error('cameraIndex must be a non-negative number')
			selectedCamera = index
			if (ctxRef?.moduleDir) saveSelection(ctxRef.moduleDir)
			const restarted = startBridgeProcess(ctxRef.moduleDir, selectedCamera)
			const status = await pixyBridge.control({ command: 'status' }).catch((err) => ({ ok: false, error: err.message }))
			const full = await enrichStatus({ ...status, ...restarted })
			ctxRef?.broadcast?.('pixy-status-updated', full)
			return full
		}
		case 'startBridge': {
			if (!ctxRef?.moduleDir) throw new Error('Pixy module not ready')
			const index = params.cameraIndex != null ? Number(params.cameraIndex) : selectedCamera
			const started = startBridgeProcess(ctxRef.moduleDir, index)
			await new Promise((r) => setTimeout(r, 600))
			const status = await pixyBridge.control({ command: 'status' }).catch((err) => ({ ok: false, error: err.message }))
			const full = await enrichStatus({ ...status, ...started })
			ctxRef?.broadcast?.('pixy-status-updated', full)
			return full
		}
		case 'stopBridge': {
			const stopped = stopBridgeProcess()
			const full = await enrichStatus({ ok: true, ...stopped })
			ctxRef?.broadcast?.('pixy-status-updated', full)
			return full
		}
		case 'status': {
			const status = await pixyBridge.control({ command: 'status' }).catch((err) => ({ ok: false, error: err.message }))
			return enrichStatus(status)
		}
		default: {
			const input = { ...params, command }
			const status = await pixyBridge.control(input)
			if (ctxRef?.broadcast) {
				ctxRef.broadcast('pixy-status-updated', status)
				ctxRef.emit?.('status', status)
			}
			return status
		}
	}
}

function getWsHandlers() {
	return {
		getPixyStatus: async () => {
			const status = await pixyBridge.control({ command: 'status' }).catch((err) => ({ ok: false, error: err.message }))
			return enrichStatus(status)
		},
		onPixyControl: async (input) => {
			if (input?.command === 'listDevices' || input?.command === 'selectCamera' || input?.command === 'startBridge' || input?.command === 'stopBridge') {
				return handleCommand(input.command, input)
			}
			const status = await pixyBridge.control(input)
			ctxRef?.broadcast?.('pixy-status-updated', status)
			ctxRef?.emit?.('status', status)
			return status
		},
	}
}

async function handleHttp(request) {
	const method = (request.method || 'GET').toUpperCase()
	const pathname = String(request.path || '').replace(/^\/+|\/+$/g, '').toLowerCase()

	try {
		if (method === 'GET' && (pathname === 'api/status' || pathname === 'status' || pathname === 'api/pixy/status')) {
			const status = await handleCommand('status')
			return json(200, { success: true, ...status })
		}
		if (method === 'GET' && (pathname === 'api/devices' || pathname === 'devices')) {
			const result = await handleCommand('listDevices')
			return json(200, { success: true, ...result })
		}
		if (
			method === 'POST' &&
			(pathname === 'api/control' ||
				pathname === 'control' ||
				pathname === 'api/pixy/control' ||
				pathname === 'api/pixy/command' ||
				pathname === 'api/command')
		) {
			const body = request.body && typeof request.body === 'object' ? request.body : {}
			const { command, ...params } = body
			const status = await handleCommand(command || 'status', params)
			return json(200, { success: true, ...status })
		}
	} catch (err) {
		return json(502, { success: false, error: err.message })
	}
	return json(404, { error: 'Not found', path: pathname })
}

function getStatus() {
	return handleCommand('status')
}

function json(status, body) {
	return {
		status,
		headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
		body: JSON.stringify(body),
	}
}

module.exports = {
	start,
	stop,
	handleCommand,
	getWsHandlers,
	handleHttp,
	getStatus,
}
