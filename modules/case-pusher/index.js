'use strict'

const fs = require('fs')
const path = require('path')
const { listAllDevices } = require('./discover')
const { readSensors } = require('./sensors')
const { buildPacket, PROTOCOLS } = require('./protocols')
const { stopGcb200, sendToDevice } = require('./transport')

let ctxRef = null
let timer = null
let pushing = false
let lastPush = null
let lastError = null
let config = null

function configFile(moduleDir) {
	return path.join(moduleDir, 'devices.json')
}

function defaultConfig() {
	return {
		intervalMs: 1000,
		stopGcb200OnStart: true,
		devices: [
			{
				id: 'gcb200-main',
				label: 'GCB200 / USB35 bracket',
				enabled: true,
				transport: 'serial',
				path: 'COM3',
				protocol: 'gcb200_serial_a9',
				baud: 115200,
				reportId: 0,
				custom: { size: 20, writes: [] },
				map: {
					cpuTemp: 'cpuTemp',
					gpuTemp: 'gpuTemp',
					cpuLoad: 'cpuLoad',
					gpuLoad: 'gpuLoad',
				},
			},
		],
	}
}

function loadConfig(moduleDir) {
	const p = configFile(moduleDir)
	if (!fs.existsSync(p)) {
		config = defaultConfig()
		saveConfig(moduleDir)
		return config
	}
	try {
		config = { ...defaultConfig(), ...JSON.parse(fs.readFileSync(p, 'utf8')) }
		if (!Array.isArray(config.devices)) config.devices = defaultConfig().devices
		return config
	} catch {
		config = defaultConfig()
		return config
	}
}

function saveConfig(moduleDir, next = config) {
	config = next || config || defaultConfig()
	fs.writeFileSync(configFile(moduleDir), JSON.stringify(config, null, 2))
	return config
}

function resolveValues(sensors, map = {}) {
	return {
		cpuTemp: sensors[map.cpuTemp || 'cpuTemp'],
		gpuTemp: sensors[map.gpuTemp || 'gpuTemp'],
		cpuLoad: sensors[map.cpuLoad || 'cpuLoad'],
		gpuLoad: sensors[map.gpuLoad || 'gpuLoad'],
	}
}

async function pushOnce() {
	if (!config) return
	const sensors = await readSensors()
	const results = []
	for (const device of config.devices || []) {
		if (!device.enabled) continue
		try {
			const values = resolveValues(sensors, device.map)
			const built = buildPacket(device.protocol, values, device.custom || {})
			const target = {
				transport: device.transport || built.transportHint,
				path: device.path,
				pathHex: device.pathHex,
			}
			const sent = await sendToDevice(target, built.packet, {
				baud: device.baud || 115200,
				reportId: built.reportId ?? device.reportId ?? 0,
			})
			results.push({
				id: device.id,
				ok: true,
				hex: Buffer.from(built.packet).toString('hex'),
				values,
				...sent,
			})
		} catch (err) {
			results.push({ id: device.id, ok: false, error: err.message })
			lastError = err.message
		}
	}
	lastPush = { at: Date.now(), sensors, results }
	ctxRef?.emit?.('push', lastPush)
	ctxRef?.broadcast?.('case-push-updated', lastPush)
	return lastPush
}

function startPushLoop() {
	stopPushLoop()
	pushing = true
	const tick = async () => {
		if (!pushing) return
		try {
			await pushOnce()
		} catch (err) {
			lastError = err.message
		}
	}
	tick()
	timer = setInterval(tick, Math.max(300, Number(config?.intervalMs) || 1000))
	timer.unref?.()
}

function stopPushLoop() {
	pushing = false
	if (timer) clearInterval(timer)
	timer = null
}

async function start(ctx) {
	ctxRef = ctx
	loadConfig(ctx.moduleDir)
	ctx.log('info', 'Case pusher module loaded (idle until startPush)')
}

async function stop() {
	stopPushLoop()
	ctxRef = null
}

async function handleCommand(command, params = {}) {
	switch (command) {
		case 'status':
			return {
				ok: true,
				pushing,
				lastPush,
				lastError,
				protocols: PROTOCOLS,
				config,
			}
		case 'listDevices':
			return listAllDevices()
		case 'getConfig':
			return config || loadConfig(ctxRef.moduleDir)
		case 'saveConfig': {
			const next = params.config || params
			if (!next || typeof next !== 'object') throw new Error('config object required')
			const saved = saveConfig(ctxRef.moduleDir, {
				...defaultConfig(),
				...config,
				...next,
				devices: Array.isArray(next.devices) ? next.devices : config.devices,
			})
			if (pushing) startPushLoop()
			return { ok: true, config: saved }
		}
		case 'stopGcb200':
			return stopGcb200()
		case 'startPush': {
			if (config?.stopGcb200OnStart !== false) await stopGcb200()
			startPushLoop()
			return { ok: true, pushing: true, message: 'Pushing to enabled devices' }
		}
		case 'stopPush':
			stopPushLoop()
			return { ok: true, pushing: false, message: 'Push stopped' }
		case 'testOnce': {
			if (params.stopGcb200) await stopGcb200()
			return pushOnce()
		}
		default:
			throw new Error(`Unknown case-pusher command: ${command}`)
	}
}

async function handleHttp(request) {
	const method = (request.method || 'GET').toUpperCase()
	const pathname = String(request.path || '').replace(/^\/+|\/+$/g, '').toLowerCase()
	try {
		if (method === 'GET' && (pathname === 'api/status' || pathname === 'status')) {
			return json(200, { success: true, ...(await handleCommand('status')) })
		}
		if (method === 'POST' && (pathname === 'api/command' || pathname === 'api/case-pusher/command')) {
			const body = request.body && typeof request.body === 'object' ? request.body : {}
			const { command, ...params } = body
			const result = await handleCommand(command || 'status', params)
			return json(200, { success: true, result })
		}
	} catch (err) {
		return json(500, { success: false, error: err.message })
	}
	return json(404, { error: 'Not found', path: pathname })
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
	handleHttp,
	getStatus: () => handleCommand('status'),
}
