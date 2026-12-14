'use strict'

const { execFile } = require('child_process')
const { promisify } = require('util')

const execFileAsync = promisify(execFile)

const PIXY_VID = '328F'
const PIXY_PID = '00C0'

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

/**
 * How Pixy is found:
 * 1) USB PnP: VID_328F / PID_00C0 (EMEET Pixy composite device)
 * 2) HID vendor interface for tracking/privacy/gestures (hid.enumerate in Python bridge)
 * 3) DirectShow camera index for pan/tilt/zoom (OpenCV CAP_DSHOW)
 * Prefer cameras whose name contains PIXY / EMEET; if several, user picks from dropdown.
 */
async function discoverPixyDevices() {
	if (process.platform !== 'win32') {
		return {
			ok: false,
			method: 'unsupported',
			usbDevices: [],
			cameras: [],
			note: 'Pixy discovery is implemented for Windows here',
		}
	}

	const script = `
$ErrorActionPreference = 'SilentlyContinue'
$usb = @()
Get-PnpDevice -Status OK | Where-Object { $_.InstanceId -match 'VID_328F.*PID_00C0' } | ForEach-Object {
  $usb += [pscustomobject]@{
    friendlyName = $_.FriendlyName
    class = $_.Class
    instanceId = $_.InstanceId
    status = [string]$_.Status
  }
}

# Enumerate cameras via WMI (order is not guaranteed = DirectShow index; we still prefer Pixy-named ones)
$cams = @()
$idx = 0
Get-CimInstance Win32_PnPEntity | Where-Object {
  $_.PNPClass -eq 'Camera' -or $_.Name -match 'Camera|PIXY|EMEET|USB Video'
} | Sort-Object Name | ForEach-Object {
  $name = $_.Name
  $isPixy = ($name -match 'PIXY|EMEET') -or ($_.DeviceID -match 'VID_328F')
  $cams += [pscustomobject]@{
    suggestedIndex = $idx
    name = $name
    deviceId = $_.DeviceID
    isPixy = [bool]$isPixy
  }
  $idx++
}

# Also list Imaging devices that look like Pixy even if PNPClass differs
Get-PnpDevice -Class Camera -Status OK -ErrorAction SilentlyContinue | ForEach-Object {
  if ($_.InstanceId -match 'VID_328F' -or $_.FriendlyName -match 'PIXY|EMEET') {
    $exists = $false
    foreach ($c in $cams) { if ($c.deviceId -eq $_.InstanceId) { $exists = $true } }
    if (-not $exists) {
      $cams += [pscustomobject]@{
        suggestedIndex = $cams.Count
        name = $_.FriendlyName
        deviceId = $_.InstanceId
        isPixy = $true
      }
    }
  }
}

[pscustomobject]@{
  usbDevices = $usb
  cameras = $cams
  method = 'Windows PnP USB VID_328F/PID_00C0 + camera list (prefer PIXY/EMEET names)'
} | ConvertTo-Json -Compress -Depth 6
`

	try {
		const raw = await runPs(script)
		const data = parseJson(raw, { usbDevices: [], cameras: [] })
		const usbDevices = Array.isArray(data.usbDevices) ? data.usbDevices : data.usbDevices ? [data.usbDevices] : []
		let cameras = Array.isArray(data.cameras) ? data.cameras : data.cameras ? [data.cameras] : []

		// Prefer Pixy-named cameras first in the list for the dropdown default
		cameras = [...cameras].sort((a, b) => Number(b.isPixy) - Number(a.isPixy))

		// If we found USB Pixy but no named camera, still offer indexes 0..3 as fallback choices
		if (usbDevices.length && !cameras.some((c) => c.isPixy)) {
			for (let i = 0; i < Math.max(4, usbDevices.length); i++) {
				if (!cameras.some((c) => Number(c.suggestedIndex) === i)) {
					cameras.push({
						suggestedIndex: i,
						name: `Camera index ${i}${i === 0 ? ' (try first)' : ''}`,
						deviceId: null,
						isPixy: i === 0,
						fallback: true,
					})
				}
			}
		}

		return {
			ok: true,
			method: data.method || 'Windows PnP',
			vid: PIXY_VID,
			pid: PIXY_PID,
			usbDevices,
			cameras,
			note: 'HID control uses VID 328F / PID 00C0. PTZ uses a DirectShow camera index — pick the Pixy entry if more than one camera exists.',
		}
	} catch (err) {
		return {
			ok: false,
			method: 'pnp',
			usbDevices: [],
			cameras: [
				{ suggestedIndex: 0, name: 'Camera index 0', isPixy: true, fallback: true },
				{ suggestedIndex: 1, name: 'Camera index 1', isPixy: false, fallback: true },
			],
			error: err.message,
		}
	}
}

module.exports = { discoverPixyDevices, PIXY_VID, PIXY_PID }
