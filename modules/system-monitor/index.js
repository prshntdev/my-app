'use strict'

const { collectStats, sampleCpuPercent, memoryStats, gpuStats } = require('./collector')
const caseDisplay = require('./caseDisplay')

let ctxRef = null
let timer = null
let lastStats = null
let lastCase = null
let lastCaseAt = 0

async function refreshRuntime(force = false) {
	if (!force && lastCase && Date.now() - lastCaseAt < 4000) return lastCase
	const runtime = await caseDisplay.getPusherStatus()
	lastCase = { ok: true, runtime }
	lastCaseAt = Date.now()
	return lastCase
}

async function publish() {
	try {
		lastStats = await collectStats({ includeCase: false })
		lastStats.caseDisplay = await refreshRuntime(false)
		ctxRef?.broadcast?.('system-stats-updated', lastStats)
		ctxRef?.emit?.('stats', lastStats)
	} catch (err) {
		ctxRef?.log?.('warn', `stats collect failed: ${err.message}`)
	}
}

async function start(ctx) {
	ctxRef = ctx
	sampleCpuPercent()
	await publish()
	timer = setInterval(publish, 2000)
	timer.unref?.()
	ctx.log('info', 'System monitor module started')
}

async function stop() {
	if (timer) clearInterval(timer)
	timer = null
	ctxRef = null
	lastStats = null
	lastCase = null
}

async function handleCommand(command, params = {}) {
	switch (command) {
		case 'status':
			lastStats = await collectStats({ includeCase: false })
			lastStats.caseDisplay = await refreshRuntime(true)
			return lastStats
		case 'getCpu': {
			const stats = await collectStats({ includeCase: false })
			return stats.cpu
		}
		case 'getMemory':
			return memoryStats()
		case 'getGpu':
			return gpuStats()
		case 'listDevices':
		case 'discoverCase':
			return caseDisplay.discoverCaseHidDevices()
		case 'getCaseStatus':
			return refreshRuntime(true)
		case 'getCaseFull': {
			const full = await caseDisplay.collectCaseDisplayInfo()
			lastCase = { ok: true, runtime: full.runtime }
			lastCaseAt = Date.now()
			return full
		}
		case 'stopService': {
			const result = await caseDisplay.stopService(params.service || params.name || caseDisplay.MSI_SERVICE)
			await refreshRuntime(true)
			return result
		}
		case 'startService': {
			const result = await caseDisplay.startService(params.service || params.name || caseDisplay.MSI_SERVICE)
			await refreshRuntime(true)
			return result
		}
		case 'stopPusher': {
			const result = await caseDisplay.stopPusher()
			await refreshRuntime(true)
			return result
		}
		default:
			throw new Error(`Unknown system-monitor command: ${command}`)
	}
}

function getWsHandlers() {
	return {
		getSystemStats: async () => lastStats || collectStats({ includeCase: false }),
	}
}

async function handleHttp(request) {
	const method = (request.method || 'GET').toUpperCase()
	const pathname = String(request.path || '').replace(/^\/+|\/+$/g, '').toLowerCase()
	try {
		if (method === 'GET' && (pathname === 'api/status' || pathname === 'api/stats' || pathname === 'status')) {
			const stats = await handleCommand('status')
			return json(200, { success: true, ...stats })
		}
		if (method === 'POST' && (pathname === 'api/command' || pathname === 'api/system-monitor/command')) {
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

function getStatus() {
	return lastStats || { ok: false, error: 'no sample yet' }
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
