'use strict'

const fs = require('fs')
const net = require('net')
const path = require('path')
const { execFile, spawn } = require('child_process')
const { promisify } = require('util')

const execFileAsync = promisify(execFile)
const SDK_HOST = '127.0.0.1'
const SDK_PORT = 6742

function findOpenRgbExe() {
	const candidates = [
		process.env.OPENRGB_PATH,
		'C:\\Program Files\\OpenRGB\\OpenRGB.exe',
		'C:\\Program Files (x86)\\OpenRGB\\OpenRGB.exe',
		path.join(process.env.LOCALAPPDATA || '', 'Programs', 'OpenRGB', 'OpenRGB.exe'),
	].filter(Boolean)
	for (const p of candidates) {
		try {
			if (fs.existsSync(p)) return p
		} catch (_) {}
	}
	return 'OpenRGB'
}

function connect(host = SDK_HOST, port = SDK_PORT, timeoutMs = 800) {
	return new Promise((resolve, reject) => {
		const socket = net.connect({ host, port })
		const timer = setTimeout(() => {
			socket.destroy()
			reject(new Error('OpenRGB not reachable on 127.0.0.1:6742 — start OpenRGB with SDK server enabled'))
		}, timeoutMs)
		socket.once('connect', () => {
			clearTimeout(timer)
			resolve(socket)
		})
		socket.once('error', (err) => {
			clearTimeout(timer)
			reject(err)
		})
	})
}

async function probe() {
	try {
		const socket = await connect()
		socket.end()
		return { ok: true, host: SDK_HOST, port: SDK_PORT, exe: findOpenRgbExe() }
	} catch (err) {
		return { ok: false, error: err.message, exe: findOpenRgbExe() }
	}
}

async function ensureServer() {
	const existing = await probe()
	if (existing.ok) return existing
	const exe = findOpenRgbExe()
	if (!exe || exe === 'OpenRGB') {
		return { ok: false, error: 'OpenRGB.exe not found — install OpenRGB' }
	}
	try {
		spawn(exe, ['--server', '--server-port', String(SDK_PORT)], {
			detached: true,
			stdio: 'ignore',
			windowsHide: false,
		}).unref()
	} catch (err) {
		return { ok: false, error: `Failed to start OpenRGB: ${err.message}`, exe }
	}
	for (let i = 0; i < 10; i++) {
		await new Promise((r) => setTimeout(r, 500))
		const p = await probe()
		if (p.ok) return { ...p, started: true }
	}
	return { ok: false, error: 'OpenRGB started but SDK port 6742 not ready yet', exe }
}

async function applyViaCli({ color = '#2f7bff', brightness = 100, mode = 'static', device = null } = {}) {
	const exe = findOpenRgbExe()
	const hex = String(color).replace(/^#/, '')
	const bri = Math.max(0, Math.min(100, Math.round(Number(brightness) || 0)))
	const args = ['--color', hex, '--brightness', String(bri)]
	if (mode && mode !== 'static') args.push('--mode', String(mode))
	if (mode === 'off' || bri <= 0) {
		args.length = 0
		args.push('--color', '000000', '--brightness', '0')
	}
	if (device != null && device !== '' && device !== 'openrgb:all') args.push('--device', String(device))

	await ensureServer()

	try {
		const { stdout, stderr } = await execFileAsync(exe, args, { windowsHide: true, timeout: 12000 })
		return { ok: true, via: 'openrgb-cli', exe, stdout: String(stdout || ''), stderr: String(stderr || '') }
	} catch (err) {
		const probeResult = await probe()
		return {
			ok: false,
			via: 'none',
			exe,
			error: err.message,
			openrgbServer: probeResult,
			hint: probeResult.ok
				? 'OpenRGB SDK is up but CLI apply failed — check device selection in OpenRGB'
				: 'Start OpenRGB (SDK server on port 6742) or reinstall OpenRGB',
		}
	}
}

module.exports = { probe, applyViaCli, connect, ensureServer, findOpenRgbExe }
