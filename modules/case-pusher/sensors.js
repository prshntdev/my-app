'use strict'

const { execFile } = require('child_process')
const { promisify } = require('util')
const path = require('path')
const os = require('os')

const execFileAsync = promisify(execFile)

let lastCpu = null

function sampleCpuPercent() {
	let idle = 0
	let total = 0
	for (const cpu of os.cpus()) {
		const t = cpu.times
		idle += t.idle
		total += t.user + t.nice + t.sys + t.idle + t.irq
	}
	const now = { idle, total }
	if (!lastCpu) {
		lastCpu = now
		return 0
	}
	const idleDelta = now.idle - lastCpu.idle
	const totalDelta = now.total - lastCpu.total
	lastCpu = now
	if (totalDelta <= 0) return 0
	return Math.max(0, Math.min(100, (1 - idleDelta / totalDelta) * 100))
}

async function nvidiaGpu() {
	try {
		const { stdout } = await execFileAsync(
			'nvidia-smi',
			['--query-gpu=temperature.gpu,utilization.gpu', '--format=csv,noheader,nounits'],
			{ windowsHide: true, timeout: 3000 }
		)
		const line = String(stdout || '').trim().split(/\r?\n/)[0] || ''
		const parts = line.split(',').map((p) => p.trim())
		return {
			temp: Number(parts[0]) || 0,
			util: Number(parts[1]) || 0,
		}
	} catch {
		return { temp: 0, util: 0 }
	}
}

/** MSI CPU_Engine_x64.dll (app root) via helper — needs Admin for NTIO on many PCs */
async function msiCpuTempC() {
	if (process.platform !== 'win32') return null
	const script = path.join(__dirname, 'msi_cpu_temp.py')
	try {
		const { stdout, stderr } = await execFileAsync('python', [script], {
			windowsHide: true,
			timeout: 8000,
			cwd: path.resolve(__dirname, '..', '..'),
		})
		const raw = String(stdout || '').trim()
		const data = JSON.parse(raw || '{}')
		if (data && data.ok && Number.isFinite(Number(data.cpuTemp))) {
			return Number(data.cpuTemp)
		}
		if (stderr) {
			// keep quiet in normal path; callers see cpuTempAvailable
		}
		return null
	} catch {
		return null
	}
}

async function wmiCpuTempC() {
	if (process.platform !== 'win32') return null
	const script = `
$ErrorActionPreference='SilentlyContinue'
try {
  $s = Get-CimInstance -Namespace root/LibreHardwareMonitor -ClassName Sensor -ErrorAction Stop |
    Where-Object { $_.SensorType -eq 'Temperature' -and ($_.Name -match 'Package|Tctl|CCD|CPU|Core') } |
    Sort-Object Value -Descending |
    Select-Object -First 1 Value
  if ($s -and $s.Value -ne $null -and [double]$s.Value -gt 0) { [math]::Round([double]$s.Value,0); return }
} catch {}
try {
  $s = Get-CimInstance -Namespace root/OpenHardwareMonitor -ClassName Sensor -ErrorAction Stop |
    Where-Object { $_.SensorType -eq 'Temperature' -and ($_.Name -match 'Package|CPU|Core') } |
    Sort-Object Value -Descending |
    Select-Object -First 1 Value
  if ($s -and $s.Value -ne $null -and [double]$s.Value -gt 0) { [math]::Round([double]$s.Value,0); return }
} catch {}
$z = Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction SilentlyContinue |
  Select-Object -First 1 CurrentTemperature
if ($z -and $z.CurrentTemperature) {
  $c = [math]::Round(($z.CurrentTemperature / 10) - 273.15, 0)
  if ($c -gt 0 -and $c -lt 125) { $c }
}
`
	try {
		const { stdout } = await execFileAsync(
			'powershell.exe',
			['-NoProfile', '-NonInteractive', '-Command', script],
			{ windowsHide: true, timeout: 5000 }
		)
		const n = Number(String(stdout || '').trim())
		return Number.isFinite(n) && n > 0 ? n : null
	} catch {
		return null
	}
}

async function cpuTempC() {
	const msi = await msiCpuTempC()
	if (msi != null) return msi
	return wmiCpuTempC()
}

async function readSensors() {
	sampleCpuPercent()
	await new Promise((r) => setTimeout(r, 120))
	const [gpu, cpuTemp] = await Promise.all([nvidiaGpu(), cpuTempC()])
	return {
		cpuTemp: cpuTemp == null ? 0 : cpuTemp,
		gpuTemp: gpu.temp,
		cpuLoad: sampleCpuPercent(),
		gpuLoad: gpu.util,
		cpuTempAvailable: cpuTemp != null,
		cpuTempSource: cpuTemp != null ? 'msi-cpu-engine-or-wmi' : null,
	}
}

module.exports = { readSensors, sampleCpuPercent, msiCpuTempC }
