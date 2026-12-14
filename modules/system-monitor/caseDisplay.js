'use strict'

const { execFile } = require('child_process')
const { promisify } = require('util')

const execFileAsync = promisify(execFile)

/** Known / likely in-case HID display vendors seen on this machine and common panels */
const KNOWN_CASE_VIDS = {
	'0DB0': 'MSI (case / HID panel)',
	'5131': 'JONSBO / Ocypus / Ruituo style panel',
	'2022': 'Antec Vortex View style panel',
	'0416': 'Winbond / generic LCD bridge (sometimes)',
}

const PUSHER_PROCESS = 'GCB200'
const MSI_SERVICE = 'MSI_Case_Service'

async function runPs(script, timeout = 8000) {
	try {
		const { stdout } = await execFileAsync(
			'powershell.exe',
			['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
			{ windowsHide: true, timeout, maxBuffer: 2 * 1024 * 1024 }
		)
		return String(stdout || '').trim()
	} catch (err) {
		const stderr = String(err.stderr || err.message || '')
		throw new Error(stderr.split(/\r?\n/).filter(Boolean).pop() || err.message)
	}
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
 * How discovery works (same idea as GCB200 / usb_hid.exe and MSI_Case_Service):
 * Windows PnP enumerates USB → HID interfaces. Vendor panels expose a vendor usage
 * page (often FF00). Software matches VID/PID (and sometimes usage page), opens the
 * HID path, then writes output reports with CPU/GPU temps.
 */
async function discoverCaseHidDevices() {
	if (process.platform !== 'win32') {
		return { ok: false, method: 'unsupported', devices: [], note: 'Case HID discovery is Windows-only here' }
	}

	const script = `
$ErrorActionPreference = 'SilentlyContinue'
$known = @('0DB0','5131','2022','0416')
$devs = Get-PnpDevice -Status OK | Where-Object {
  $_.InstanceId -match 'VID_[0-9A-Fa-f]{4}' -and (
    $_.Class -eq 'HIDClass' -or $_.Class -eq 'USB' -or $_.FriendlyName -match 'HID|vendor-defined'
  )
}
$rows = foreach ($d in $devs) {
  if ($d.InstanceId -notmatch 'VID_([0-9A-Fa-f]{4}).*PID_([0-9A-Fa-f]{4})') { continue }
  $vendorId = $Matches[1].ToUpper()
  $productId = $Matches[2].ToUpper()
  $usage = $null
  if ($d.InstanceId -match 'UP:([0-9A-Fa-f]+)') { $usage = $Matches[1].ToUpper() }
  $likely = ($known -contains $vendorId) -or ($d.InstanceId -match 'UP:FF00') -or ($d.FriendlyName -match 'vendor-defined')
  if (-not $likely) { continue }
  [pscustomobject]@{
    friendlyName = $d.FriendlyName
    class = $d.Class
    status = "$($d.Status)"
    vid = $vendorId
    pid = $productId
    usagePage = $usage
    instanceId = $d.InstanceId
    likelyCasePanel = (($known -contains $vendorId) -or ($usage -eq 'FF00'))
  }
}
if ($rows) { @($rows) | ConvertTo-Json -Compress -Depth 4 } else { '[]' }
`
	try {
		const raw = await runPs(script)
		const parsed = parseJson(raw, [])
		const devices = (Array.isArray(parsed) ? parsed : [parsed]).filter(Boolean).map((d) => ({
			...d,
			vendorHint: KNOWN_CASE_VIDS[d.vid] || null,
		}))
		return {
			ok: true,
			method: 'Windows PnP (SetupDi / Get-PnpDevice) by VID/PID + HID usage page FF00',
			devices,
			note: 'GCB200 (usb_hid.exe) and MSI_Case_Service open matching HID paths and write temp frames; the panel does not invent CPU/GPU temps itself.',
		}
	} catch (err) {
		return { ok: false, method: 'pnp', devices: [], error: err.message }
	}
}

async function getPusherStatus() {
	if (process.platform !== 'win32') return { running: false }
	const script = `
$ErrorActionPreference='SilentlyContinue'
$p = Get-CimInstance Win32_Process -Filter "Name='GCB200.exe'" | Select-Object -First 1 ProcessId,Name,ExecutablePath
$svc = Get-Service -Name 'MSI_Case_Service' -ErrorAction SilentlyContinue
$svcObj = $null
if ($svc) {
  $svcObj = [pscustomobject]@{
    Name = $svc.Name
    Status = [string]$svc.Status
    StartType = [string]$svc.StartType
    canStop = [bool]$svc.CanStop
  }
}
$svcProc = $null
if ($svc) {
  $svcProc = Get-CimInstance Win32_Service -Filter "Name='MSI_Case_Service'" | Select-Object ProcessId,PathName
}
[pscustomobject]@{
  pusher = $p
  service = $svcObj
  serviceProcess = $svcProc
} | ConvertTo-Json -Compress -Depth 5
`
	try {
		const data = parseJson(await runPs(script), {})
		const pusher = data.pusher || null
		const service = data.service || null
		const serviceProcess = data.serviceProcess || null
		return {
			pusher: {
				name: PUSHER_PROCESS,
				running: Boolean(pusher?.ProcessId),
				pid: pusher?.ProcessId || null,
				path:
					pusher?.ExecutablePath ||
					'C:\\Program Files (x86)\\GCB200\\GCB200\\GCB200\\GCB200.exe',
				internalName: 'usb_hid.exe',
				role: 'Reads CPU/GPU sensors and pushes values to the in-case HID display',
			},
			service: service
				? {
						name: service.Name || MSI_SERVICE,
						status: service.Status,
						startType: service.StartType,
						canStop: Boolean(service.canStop),
						pid: serviceProcess?.ProcessId || null,
						path: serviceProcess?.PathName || null,
						role: 'MSI Center case service (MsiHid.dll) — also talks to MSI HID case hardware',
					}
				: { name: MSI_SERVICE, status: 'Missing', canStop: false },
		}
	} catch (err) {
		return { error: err.message, pusher: { running: false }, service: { name: MSI_SERVICE, status: 'Unknown' } }
	}
}

async function stopService(serviceName = MSI_SERVICE) {
	const name = String(serviceName || MSI_SERVICE).replace(/[^A-Za-z0-9_\-]/g, '')
	if (!name) throw new Error('Invalid service name')
	const script = `
$ErrorActionPreference='Stop'
$svc = Get-Service -Name '${name}'
if ($svc.Status -eq 'Stopped') { @{ ok=$true; status='Stopped'; message='Already stopped' } | ConvertTo-Json -Compress; return }
Stop-Service -Name '${name}' -Force
Start-Sleep -Milliseconds 400
$svc2 = Get-Service -Name '${name}'
@{ ok=($svc2.Status -eq 'Stopped'); status="$($svc2.Status)"; message="Stop requested for ${name}" } | ConvertTo-Json -Compress
`
	try {
		return { ...parseJson(await runPs(script, 15000), {}), service: name }
	} catch (err) {
		return {
			ok: false,
			service: name,
			error: err.message,
			hint: 'Stopping a Windows service usually needs the host running as Administrator',
		}
	}
}

async function startService(serviceName = MSI_SERVICE) {
	const name = String(serviceName || MSI_SERVICE).replace(/[^A-Za-z0-9_\-]/g, '')
	const script = `
$ErrorActionPreference='Stop'
Start-Service -Name '${name}'
Start-Sleep -Milliseconds 400
$svc = Get-Service -Name '${name}'
@{ ok=($svc.Status -eq 'Running'); status="$($svc.Status)"; message="Start requested for ${name}" } | ConvertTo-Json -Compress
`
	try {
		return { ...parseJson(await runPs(script, 15000), {}), service: name }
	} catch (err) {
		return {
			ok: false,
			service: name,
			error: err.message,
			hint: 'Starting a Windows service usually needs Administrator',
		}
	}
}

async function stopPusher() {
	const script = `
$ErrorActionPreference='SilentlyContinue'
$procs = Get-Process -Name 'GCB200' -ErrorAction SilentlyContinue
if (-not $procs) { @{ ok=$true; stopped=$true; message='GCB200 was not running'; pids=@() } | ConvertTo-Json -Compress; return }
$pids = @($procs | Select-Object -ExpandProperty Id)
Stop-Process -Name 'GCB200' -Force -ErrorAction Stop
Start-Sleep -Milliseconds 300
$still = Get-Process -Name 'GCB200' -ErrorAction SilentlyContinue
@{ ok=(-not $still); stopped=(-not $still); message='Stop requested for GCB200'; pids=$pids } | ConvertTo-Json -Compress
`
	try {
		return parseJson(await runPs(script, 10000), { ok: false })
	} catch (err) {
		return {
			ok: false,
			error: err.message,
			hint: 'If access is denied, run the host as Administrator or end GCB200 from Task Manager',
		}
	}
}

async function collectCaseDisplayInfo() {
	const [hid, runtime] = await Promise.all([discoverCaseHidDevices(), getPusherStatus()])
	return {
		ok: true,
		discovery: hid,
		runtime,
	}
}

module.exports = {
	KNOWN_CASE_VIDS,
	PUSHER_PROCESS,
	MSI_SERVICE,
	discoverCaseHidDevices,
	getPusherStatus,
	stopService,
	startService,
	stopPusher,
	collectCaseDisplayInfo,
}
