'use strict'

const fs = require('fs')
const path = require('path')
const { execFile } = require('child_process')
const { promisify } = require('util')
const openrgb = require('./openrgb')

const execFileAsync = promisify(execFile)

let ctxRef = null
let config = null

function configPath(moduleDir) {
	return path.join(moduleDir, 'lights.json')
}

function defaultConfig() {
	return {
		color: '#2f7bff',
		brightness: 80,
		mode: 'static',
		selectedDeviceIds: [],
		presets: [
			{ id: 'studio', name: 'Studio Blue', color: '#2f7bff', brightness: 80 },
			{ id: 'warm', name: 'Warm', color: '#ff8a3d', brightness: 70 },
			{ id: 'mint', name: 'Mint', color: '#3dd6c6', brightness: 75 },
			{ id: 'off', name: 'Off', color: '#000000', brightness: 0 },
		],
	}
}

function loadConfig(moduleDir) {
	const p = configPath(moduleDir)
	if (!fs.existsSync(p)) {
		config = defaultConfig()
		fs.writeFileSync(p, JSON.stringify(config, null, 2))
		return config
	}
	try {
		config = { ...defaultConfig(), ...JSON.parse(fs.readFileSync(p, 'utf8')) }
	} catch {
		config = defaultConfig()
	}
	return config
}

function saveConfig(moduleDir, next) {
	config = { ...defaultConfig(), ...config, ...next }
	fs.writeFileSync(configPath(moduleDir), JSON.stringify(config, null, 2))
	return config
}

async function listMysticDevices() {
	if (process.platform !== 'win32') return []
	const script = `
$ErrorActionPreference='SilentlyContinue'
$rows=@()
Get-PnpDevice -Status OK | Where-Object { $_.InstanceId -match 'VID_0DB0' } | ForEach-Object {
  if ($_.InstanceId -match 'VID_([0-9A-F]{4}).*PID_([0-9A-F]{4})') {
    $rows += [pscustomobject]@{
      id = ('mystic:' + $Matches[1] + ':' + $Matches[2])
      name = $_.FriendlyName
      vid = $Matches[1]
      pid = $Matches[2]
      instanceId = $_.InstanceId
      kind = 'mystic-light'
    }
  }
}
if ($rows) { @($rows) | ConvertTo-Json -Compress -Depth 4 } else { '[]' }
`
	try {
		const { stdout } = await execFileAsync(
			'powershell.exe',
			['-NoProfile', '-NonInteractive', '-Command', script],
			{ windowsHide: true, timeout: 8000 }
		)
		const parsed = JSON.parse(String(stdout || '[]').trim() || '[]')
		return Array.isArray(parsed) ? parsed : [parsed]
	} catch {
		return []
	}
}

async function start(ctx) {
	ctxRef = ctx
	loadConfig(ctx.moduleDir)
	ctx.log('info', 'RGB lights module ready')
}

async function stop() {
	ctxRef = null
}

async function handleCommand(command, params = {}) {
	switch (command) {
		case 'status': {
			const rgb = await openrgb.ensureServer()
			return {
				ok: true,
				config,
				openrgb: rgb,
				note: rgb.ok
					? 'OpenRGB SDK connected — Apply sends colors to hardware'
					: 'OpenRGB not running — colors still save; install/start OpenRGB SDK to apply',
			}
		}
		case 'startOpenRgb':
			return openrgb.ensureServer()
		case 'listDevices': {
			const mystic = await listMysticDevices()
			const rgb = await openrgb.probe()
			return {
				ok: true,
				devices: [
					...mystic,
					{
						id: 'openrgb:all',
						name: 'OpenRGB — all devices',
						kind: 'openrgb',
						available: rgb.ok,
					},
				],
				openrgb: rgb,
			}
		}
		case 'getConfig':
			return config || loadConfig(ctxRef.moduleDir)
		case 'saveConfig':
			return { ok: true, config: saveConfig(ctxRef.moduleDir, params.config || params) }
		case 'apply': {
			const color = params.color || config.color
			const brightness = params.brightness != null ? params.brightness : config.brightness
			const mode = params.mode || config.mode || 'static'
			const deviceIds = params.deviceIds || config.selectedDeviceIds || []
			saveConfig(ctxRef.moduleDir, { color, brightness, mode, selectedDeviceIds: deviceIds })
			const result = await openrgb.applyViaCli({ color, brightness, mode })
			ctxRef?.emit?.('lights', { color, brightness, mode, result })
			return { ok: result.ok, color, brightness, mode, deviceIds, result }
		}
		case 'stop': {
			const result = await openrgb.applyViaCli({ color: '#000000', brightness: 0, mode: 'static' })
			saveConfig(ctxRef.moduleDir, { brightness: 0, color: '#000000' })
			return { ok: result.ok, result }
		}
		default:
			throw new Error(`Unknown rgb-lights command: ${command}`)
	}
}

async function handleHttp(request) {
	const method = (request.method || 'GET').toUpperCase()
	const pathname = String(request.path || '').replace(/^\/+|\/+$/g, '').toLowerCase()
	try {
		if (method === 'GET' && (pathname === 'api/status' || pathname === 'status')) {
			return json(200, { success: true, ...(await handleCommand('status')) })
		}
		if (method === 'POST' && (pathname === 'api/command' || pathname === 'api/rgb-lights/command')) {
			const body = request.body && typeof request.body === 'object' ? request.body : {}
			const { command, ...params } = body
			return json(200, { success: true, result: await handleCommand(command || 'status', params) })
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

module.exports = { start, stop, handleCommand, handleHttp, getStatus: () => handleCommand('status') }
