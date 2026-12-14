'use strict'

const { execFile } = require('child_process')
const { promisify } = require('util')

const execFileAsync = promisify(execFile)

async function runPs(script, timeout = 10000) {
	const { stdout } = await execFileAsync(
		'powershell.exe',
		['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
		{ windowsHide: true, timeout, maxBuffer: 2 * 1024 * 1024 }
	)
	return String(stdout || '').trim()
}

function parseJson(text, fallback) {
	if (!text) return fallback
	try {
		return JSON.parse(text)
	} catch {
		return fallback
	}
}

async function listSerialDevices() {
	if (process.platform !== 'win32') return []
	const script = `
$ErrorActionPreference='SilentlyContinue'
$rows = @()
Get-CimInstance Win32_SerialPort | ForEach-Object {
  $likely = $_.PNPDeviceID -match 'VID_1A86&PID_5722' -or $_.PNPDeviceID -match 'USB35INCHIPSV2'
  $rows += [pscustomobject]@{
    id = ('serial:' + $_.DeviceID)
    transport = 'serial'
    path = $_.DeviceID
    name = $_.Name
    description = $_.Description
    pnpId = $_.PNPDeviceID
    likelyGcb200 = [bool]$likely
  }
}
# Also COM ports from PnP that CIM might miss
Get-PnpDevice -Class Ports -Status OK | ForEach-Object {
  if ($_.FriendlyName -match '(COM\\d+)') {
    $com = $Matches[1]
    $exists = $false
    foreach ($r in $rows) { if ($r.path -eq $com) { $exists = $true } }
    if (-not $exists) {
      $likely = $_.InstanceId -match 'VID_1A86&PID_5722' -or $_.InstanceId -match 'USB35INCHIPSV2'
      $rows += [pscustomobject]@{
        id = ('serial:' + $com)
        transport = 'serial'
        path = $com
        name = $_.FriendlyName
        description = $_.FriendlyName
        pnpId = $_.InstanceId
        likelyGcb200 = [bool]$likely
      }
    }
  }
}
if ($rows) { @($rows) | ConvertTo-Json -Compress -Depth 4 } else { '[]' }
`
	try {
		const raw = await runPs(script)
		const parsed = parseJson(raw, [])
		return (Array.isArray(parsed) ? parsed : [parsed]).filter(Boolean)
	} catch {
		return []
	}
}

async function listHidDevices() {
	if (process.platform !== 'win32') return []
	// Prefer python hid if available — gives path + usage page
	try {
		const { stdout } = await execFileAsync(
			'python',
			[
				'-c',
				'import json,hid; print(json.dumps([{"id":"hid:%04x:%04x:%s"%(d["vendor_id"],d["product_id"],(d.get("path") or b"").hex()[:24]),"transport":"hid","vendorId":d["vendor_id"],"productId":d["product_id"],"path":(d.get("path") or b"").decode("utf-8","ignore") if isinstance(d.get("path"),str) else (d.get("path") or b"").decode("latin1","ignore"),"pathHex":(d.get("path") or b"").hex(),"product":d.get("product_string") or "","manufacturer":d.get("manufacturer_string") or "","usagePage":d.get("usage_page"),"usage":d.get("usage"),"interface":d.get("interface_number")} for d in hid.enumerate()]))',
			],
			{ windowsHide: true, timeout: 8000, maxBuffer: 2 * 1024 * 1024 }
		)
		const parsed = parseJson(String(stdout || '').trim(), [])
		return (Array.isArray(parsed) ? parsed : []).map((d) => ({
			...d,
			name: d.product || `HID ${Number(d.vendorId).toString(16)}:${Number(d.productId).toString(16)}`,
			likelyPanel: Number(d.usagePage) >= 0xff00 || Number(d.vendorId) === 0x5131 || Number(d.vendorId) === 0x0db0,
		}))
	} catch {
		return []
	}
}

async function listAllDevices() {
	const [serial, hid] = await Promise.all([listSerialDevices(), listHidDevices()])
	return {
		ok: true,
		serial,
		hid,
		devices: [...serial, ...hid],
		note: 'GCB200 on this machine targets serial USB35INCHIPSV2 (usually COM3). HID list is for other panels / custom protocols.',
	}
}

module.exports = { listAllDevices, listSerialDevices, listHidDevices }
