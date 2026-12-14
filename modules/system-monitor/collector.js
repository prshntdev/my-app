'use strict'

const os = require('os')
const { execFile } = require('child_process')
const { promisify } = require('util')

const execFileAsync = promisify(execFile)

let lastCpu = null

function cpuTimes() {
	let idle = 0
	let total = 0
	for (const cpu of os.cpus()) {
		const t = cpu.times
		idle += t.idle
		total += t.user + t.nice + t.sys + t.idle + t.irq
	}
	return { idle, total }
}

function sampleCpuPercent() {
	const now = cpuTimes()
	if (!lastCpu) {
		lastCpu = now
		return 0
	}
	const idleDelta = now.idle - lastCpu.idle
	const totalDelta = now.total - lastCpu.total
	lastCpu = now
	if (totalDelta <= 0) return 0
	const usage = 1 - idleDelta / totalDelta
	return Math.max(0, Math.min(100, Math.round(usage * 1000) / 10))
}

function memoryStats() {
	const total = os.totalmem()
	const free = os.freemem()
	const used = total - free
	return {
		totalBytes: total,
		freeBytes: free,
		usedBytes: used,
		usedPercent: Math.round((used / total) * 1000) / 10,
	}
}

async function run(cmd, args, timeout = 2500) {
	try {
		const { stdout } = await execFileAsync(cmd, args, {
			windowsHide: true,
			timeout,
			maxBuffer: 1024 * 1024,
		})
		return String(stdout || '')
	} catch {
		return ''
	}
}

async function nvidiaGpus() {
	const out = await run('nvidia-smi', [
		'--query-gpu=name,utilization.gpu,utilization.memory,memory.used,memory.total,temperature.gpu',
		'--format=csv,noheader,nounits',
	])
	if (!out.trim()) return []
	return out
		.trim()
		.split(/\r?\n/)
		.map((line) => {
			const parts = line.split(',').map((p) => p.trim())
			if (parts.length < 6) return null
			return {
				vendor: 'nvidia',
				name: parts[0],
				utilPercent: Number(parts[1]) || 0,
				memUtilPercent: Number(parts[2]) || 0,
				memUsedMb: Number(parts[3]) || 0,
				memTotalMb: Number(parts[4]) || 0,
				tempC: Number(parts[5]) || null,
			}
		})
		.filter(Boolean)
}

async function windowsGpuFallback() {
	if (process.platform !== 'win32') return []
	const script = [
		"$ErrorActionPreference='SilentlyContinue'",
		"$gpus = Get-CimInstance Win32_VideoController | Select-Object Name, AdapterRAM, DriverVersion",
		'if ($gpus) { $gpus | ConvertTo-Json -Compress }',
	].join('; ')
	const out = await run('powershell.exe', ['-NoProfile', '-Command', script], 4000)
	if (!out.trim()) return []
	try {
		const parsed = JSON.parse(out)
		const list = Array.isArray(parsed) ? parsed : [parsed]
		return list.map((g) => ({
			vendor: 'windows',
			name: g.Name || 'GPU',
			utilPercent: null,
			memUtilPercent: null,
			memUsedMb: null,
			memTotalMb: g.AdapterRAM ? Math.round(Number(g.AdapterRAM) / (1024 * 1024)) : null,
			tempC: null,
			driverVersion: g.DriverVersion || null,
		}))
	} catch {
		return []
	}
}

async function gpuStats() {
	const nvidia = await nvidiaGpus()
	if (nvidia.length) return { available: true, source: 'nvidia-smi', gpus: nvidia }
	const fallback = await windowsGpuFallback()
	if (fallback.length) return { available: true, source: 'wmi', gpus: fallback, note: 'Utilization needs nvidia-smi for live GPU %' }
	return { available: false, source: null, gpus: [], note: 'No GPU metrics available' }
}

async function collectStats(options = {}) {
	const includeCase = options.includeCase !== false
	const cpuPercent = sampleCpuPercent()
	// Warm second sample shortly after first call in a process that just started
	await new Promise((r) => setTimeout(r, 120))
	const cpu = {
		percent: sampleCpuPercent() || cpuPercent,
		cores: os.cpus().length,
		model: os.cpus()[0]?.model || 'CPU',
		loadAvg: os.loadavg(),
	}
	const memory = memoryStats()
	const gpu = await gpuStats()
	const result = {
		ok: true,
		timestamp: Date.now(),
		hostname: os.hostname(),
		platform: process.platform,
		uptimeSec: Math.round(os.uptime()),
		cpu,
		memory,
		gpu,
	}
	if (includeCase) {
		try {
			const { collectCaseDisplayInfo } = require('./caseDisplay')
			result.caseDisplay = await collectCaseDisplayInfo()
		} catch (err) {
			result.caseDisplay = { ok: false, error: err.message }
		}
	}
	return result
}

module.exports = { collectStats, sampleCpuPercent, memoryStats, gpuStats }
