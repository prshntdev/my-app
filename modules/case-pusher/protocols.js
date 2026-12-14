'use strict'

function clamp(n, lo, hi) {
	return Math.max(lo, Math.min(hi, Math.trunc(Number(n) || 0)))
}

/** Turing Rev A / Gamepower-style 6-byte command header (10-bit x1,y1,x2,y2 + cmd). */
function packHeader(command, x1, y1, x2, y2) {
	x1 = clamp(x1, 0, 1023)
	y1 = clamp(y1, 0, 1023)
	x2 = clamp(x2, 0, 1023)
	y2 = clamp(y2, 0, 1023)
	return Buffer.from([
		(x1 >> 2) & 0xff,
		(((x1 & 3) << 6) | (y1 >> 4)) & 0xff,
		(((y1 & 15) << 4) | (x2 >> 6)) & 0xff,
		(((x2 & 63) << 2) | (y2 >> 8)) & 0xff,
		y2 & 0xff,
		command & 0xff,
	])
}

/**
 * GCB200 / USB35INCHIPSV2 live stats (command 0xA9), 20 bytes.
 * Same family as Gamepower HeatSync reverse engineering.
 */
function buildGcb200SerialA9({ cpuTemp = 0, gpuTemp = 0, cpuLoad = 0, gpuLoad = 0 } = {}) {
	const ct = clamp(cpuTemp, 0, 99)
	const gt = clamp(gpuTemp, 0, 99)
	const cl = Math.max(0, Math.min(100, Number(cpuLoad) || 0))
	const gl = Math.max(0, Math.min(100, Number(gpuLoad) || 0))
	const body = Buffer.alloc(14)
	body[0] = Math.floor(ct / 10)
	body[1] = ct % 10
	body[2] = Math.floor(gt / 10)
	body[3] = gt % 10
	body[4] = clamp(Math.round((cl * 7) / 100), 0, 7)
	body[5] = clamp(Math.round((gl * 7) / 100), 0, 7)
	return Buffer.concat([packHeader(0xa9, Math.round(cl), gt, Math.round(cl), 0), body])
}

/** JONSBO / PC Monitor style 64-byte HID payload (no report id). */
function buildJonsboHid64({ cpuTemp = 0, gpuTemp = 0, cpuLoad = 0, gpuLoad = 0 } = {}) {
	const buf = Buffer.alloc(64)
	buf[0] = 0x00
	buf[1] = 0x01
	buf[2] = 0x02
	const ct = Math.max(0, Number(cpuTemp) || 0)
	const gt = Math.max(0, Number(gpuTemp) || 0)
	buf[3] = clamp(Math.floor(ct), 0, 255)
	buf[4] = clamp(Math.round((ct % 1) * 100), 0, 99)
	buf[5] = 0 // °C
	buf[6] = clamp(cpuLoad, 0, 100)
	buf[13] = clamp(Math.floor(gt), 0, 255)
	buf[14] = clamp(Math.round((gt % 1) * 100), 0, 99)
	buf[15] = 0
	buf[16] = clamp(gpuLoad, 0, 100)
	return buf
}

/** Custom buffer: write integer values at configured offsets. */
function buildCustom(size, writes = []) {
	const buf = Buffer.alloc(Math.max(1, Number(size) || 64))
	for (const w of writes) {
		const offset = Number(w.offset)
		if (!Number.isFinite(offset) || offset < 0 || offset >= buf.length) continue
		if (w.mode === 'digits10') {
			const v = clamp(w.value, 0, 99)
			buf[offset] = Math.floor(v / 10)
			if (offset + 1 < buf.length) buf[offset + 1] = v % 10
		} else {
			buf[offset] = clamp(w.value, 0, 255)
		}
	}
	return buf
}

function buildPacket(protocol, values, custom = {}) {
	switch (protocol) {
		case 'gcb200_serial_a9':
			return { transportHint: 'serial', packet: buildGcb200SerialA9(values) }
		case 'jonsbo_hid_64':
			return { transportHint: 'hid', packet: buildJonsboHid64(values), reportId: custom.reportId ?? 0 }
		case 'custom_serial':
			return {
				transportHint: 'serial',
				packet: buildCustom(custom.size || 20, custom.writes || []),
			}
		case 'custom_hid':
			return {
				transportHint: 'hid',
				packet: buildCustom(custom.size || 64, custom.writes || []),
				reportId: custom.reportId ?? 0,
			}
		default:
			throw new Error(`Unknown protocol: ${protocol}`)
	}
}

const PROTOCOLS = [
	{
		id: 'gcb200_serial_a9',
		name: 'GCB200 / USB35 serial 0xA9 (temps + bars)',
		transport: 'serial',
		note: 'For COM ports with serial USB35INCHIPSV2 (your GCB200 path)',
	},
	{
		id: 'jonsbo_hid_64',
		name: 'JONSBO-style HID 64-byte',
		transport: 'hid',
		note: 'Numeric HID panels (often VID 5131 / PID 2007)',
	},
	{
		id: 'custom_serial',
		name: 'Custom serial bytes',
		transport: 'serial',
		note: 'Set size + offsets yourself',
	},
	{
		id: 'custom_hid',
		name: 'Custom HID report',
		transport: 'hid',
		note: 'Set report id, size + offsets yourself',
	},
]

module.exports = {
	PROTOCOLS,
	buildPacket,
	buildGcb200SerialA9,
	buildJonsboHid64,
	packHeader,
}
