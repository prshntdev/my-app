'use strict'

const { execFile } = require('child_process')
const { promisify } = require('util')

const execFileAsync = promisify(execFile)

async function stopGcb200() {
	try {
		await execFileAsync(
			'powershell.exe',
			['-NoProfile', '-Command', "Stop-Process -Name 'GCB200' -Force -ErrorAction SilentlyContinue; 'ok'"],
			{ windowsHide: true, timeout: 8000 }
		)
		await new Promise((r) => setTimeout(r, 400))
		return { ok: true, message: 'GCB200 stop requested (needed to free COM port)' }
	} catch (err) {
		return { ok: false, error: err.message }
	}
}

async function writeSerialPowerShell(port, hexPacket, baud = 115200) {
	const safePort = String(port || '').replace(/'/g, '')
	const safeHex = String(hexPacket || '').replace(/[^0-9a-fA-F]/g, '')
	const script = `
$ErrorActionPreference = 'Stop'
$portName = '${safePort}'
$baud = ${Number(baud) || 115200}
$hex = '${safeHex}'
if (-not $hex) { throw 'empty packet' }
$bytes = New-Object byte[] ($hex.Length / 2)
for ($i = 0; $i -lt $bytes.Length; $i++) {
  $bytes[$i] = [Convert]::ToByte($hex.Substring($i * 2, 2), 16)
}
$sp = New-Object System.IO.Ports.SerialPort $portName, $baud, 'None', 8, 'One'
$sp.Handshake = 'None'
$sp.DtrEnable = $true
$sp.RtsEnable = $true
$sp.WriteTimeout = 1000
$sp.ReadTimeout = 200
try {
  $sp.Open()
  $sp.Write($bytes, 0, $bytes.Length)
  Write-Output ("OK " + $bytes.Length)
} finally {
  if ($sp.IsOpen) { $sp.Close() }
  $sp.Dispose()
}
`
	return execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
		windowsHide: true,
		timeout: 8000,
		maxBuffer: 1024 * 1024,
	})
}

function writeSerialPython(port, hexPacket, baud = 115200) {
	const script = `
import sys
try:
  import serial
except ImportError:
  print('NEED_SERIAL')
  sys.exit(3)
port = sys.argv[1]
baud = int(sys.argv[2])
data = bytes.fromhex(sys.argv[3])
ser = serial.Serial(port, baudrate=baud, bytesize=serial.EIGHTBITS, parity=serial.PARITY_NONE,
  stopbits=serial.STOPBITS_ONE, timeout=0.2, xonxoff=False, rtscts=False, dsrdtr=False)
ser.dtr = True
ser.rts = True
ser.write(data)
ser.flush()
ser.close()
print('OK', len(data))
`
	return execFileAsync('python', ['-c', script, port, String(baud), hexPacket], {
		windowsHide: true,
		timeout: 5000,
	})
}

function writeHidPython(pathHexOrPath, hexPacket, reportId = 0) {
	const script = `
import sys, hid
target = sys.argv[1]
rid = int(sys.argv[2])
payload = bytes.fromhex(sys.argv[3])
dev = hid.device()
opened = False
for d in hid.enumerate():
  p = d.get('path') or b''
  ph = p.hex() if isinstance(p, (bytes, bytearray)) else str(p)
  ps = p.decode('latin1','ignore') if isinstance(p, (bytes, bytearray)) else str(p)
  if target == ph or target == ps or target in ph or target in ps:
    try:
      dev.open_path(p if isinstance(p, (bytes, bytearray)) else p.encode('latin1'))
      opened = True
      break
    except Exception as e:
      print('OPEN_FAIL', e)
if not opened:
  print('NOT_FOUND')
  sys.exit(2)
if rid == 0 and (len(payload) in (64, 65)):
  data = payload if len(payload) == 65 else bytes([0]) + payload
else:
  data = bytes([rid & 0xff]) + payload
n = dev.write(data)
dev.close()
print('OK', n)
`
	return execFileAsync('python', ['-c', script, pathHexOrPath, String(reportId), hexPacket], {
		windowsHide: true,
		timeout: 5000,
	})
}

function extractExecError(err) {
	const stdout = String(err?.stdout || '')
	const stderr = String(err?.stderr || '')
	const message = String(err?.message || err || '')
	if (stdout.includes('NEED_SERIAL') || stderr.includes('NEED_SERIAL')) {
		return 'Python package pyserial missing. Run: pip install pyserial'
	}
	if (/Access is denied|PermissionError|UnauthorizedAccess|being used|is denied/i.test(stdout + stderr + message)) {
		return 'Serial port busy — stop GCB200 (and retry)'
	}
	const compact = (stderr || stdout || message).replace(/\s+/g, ' ').trim()
	return compact.slice(0, 280) || 'serial write failed'
}

async function writeSerial(port, hexPacket, baud = 115200) {
	try {
		const { stdout, stderr } = await writeSerialPowerShell(port, hexPacket, baud)
		const out = String(stdout || '')
		if (out.includes('OK')) return { ok: true, via: 'powershell' }
		throw new Error(stderr || out || 'serial write failed')
	} catch (psErr) {
		try {
			const { stdout, stderr } = await writeSerialPython(port, hexPacket, baud)
			const out = String(stdout || '')
			if (out.includes('NEED_SERIAL')) {
				throw new Error('Python package pyserial missing. Run: pip install pyserial')
			}
			if (!out.includes('OK')) throw new Error(stderr || out || 'serial write failed')
			return { ok: true, via: 'python' }
		} catch (pyErr) {
			const psMsg = extractExecError(psErr)
			const pyMsg = extractExecError(pyErr)
			throw new Error(psMsg.includes('busy') ? psMsg : `${psMsg} | python: ${pyMsg}`)
		}
	}
}

async function sendToDevice(device, packet, extras = {}) {
	const hex = Buffer.from(packet).toString('hex')
	if (device.transport === 'serial') {
		await writeSerial(device.path, hex, extras.baud || device.baud || 115200)
		return { ok: true, bytes: packet.length }
	}
	if (device.transport === 'hid') {
		const target = device.pathHex || device.path || ''
		try {
			const { stdout, stderr } = await writeHidPython(target, hex, extras.reportId ?? device.reportId ?? 0)
			const out = String(stdout || '')
			if (out.includes('NOT_FOUND')) throw new Error('HID device path not found — refresh devices')
			if (!out.includes('OK')) throw new Error(stderr || out || 'HID write failed')
			return { ok: true, bytes: packet.length }
		} catch (err) {
			throw new Error(extractExecError(err))
		}
	}
	throw new Error(`Unsupported transport: ${device.transport}`)
}

module.exports = { stopGcb200, sendToDevice }
