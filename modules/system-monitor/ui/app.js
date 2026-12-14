'use strict'

function fmtBytes(bytes) {
	const n = Number(bytes) || 0
	if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`
	if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(0)} MB`
	return `${Math.round(n / 1024)} KB`
}

function setBar(el, percent) {
	if (!el) return
	const p = Math.max(0, Math.min(100, Number(percent) || 0))
	el.style.width = `${p}%`
}

async function apiCommand(command, params = {}) {
	const res = await fetch('/api/system-monitor/command', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ command, ...params }),
	})
	const data = await res.json().catch(() => ({}))
	if (!res.ok || data.success === false) throw new Error(data.error || `HTTP ${res.status}`)
	return data.result !== undefined ? data.result : data
}

function renderServices(caseDisplay) {
	const root = document.getElementById('svcRows')
	const pusher = caseDisplay?.runtime?.pusher || {}
	const service = caseDisplay?.runtime?.service || {}
	const msiOn = String(service.status || '').toLowerCase() === 'running'
	const gcbOn = !!pusher.running

	root.innerHTML = `
		<div class="svc-row">
			<div>
				<div class="svc-name">Case display</div>
				<div class="svc-state ${msiOn ? 'on' : 'off'}">${msiOn ? 'Running' : 'Stopped'}</div>
			</div>
			<div class="svc-actions">
				<button type="button" class="dl-btn dl-btn-primary" id="btnStartService" ${msiOn ? 'disabled' : ''}>Start</button>
				<button type="button" class="dl-btn" id="btnStopService" ${msiOn ? '' : 'disabled'}>Stop</button>
			</div>
		</div>
		<div class="svc-row">
			<div>
				<div class="svc-name">Temp pusher</div>
				<div class="svc-state ${gcbOn ? 'on' : 'off'}">${gcbOn ? 'Running' : 'Stopped'}</div>
			</div>
			<div class="svc-actions">
				<a class="dl-btn dl-btn-primary" href="/apps/case-pusher/">Open</a>
				<button type="button" class="dl-btn" id="btnStopPusher" ${gcbOn ? '' : 'disabled'}>Stop</button>
			</div>
		</div>
	`

	document.getElementById('btnStartService')?.addEventListener('click', () => runAction('startService', { service: 'MSI_Case_Service' }))
	document.getElementById('btnStopService')?.addEventListener('click', () => runAction('stopService', { service: 'MSI_Case_Service' }))
	document.getElementById('btnStopPusher')?.addEventListener('click', () => runAction('stopPusher'))
}

function render(stats) {
	const meta = document.getElementById('meta')
	if (!stats?.ok) {
		meta.textContent = stats?.error || 'Monitor unavailable'
		return
	}

	meta.textContent = `${stats.hostname || 'PC'} · ${stats.cpu?.cores || '?'} cores`

	const cpuPct = stats.cpu?.percent ?? 0
	document.getElementById('cpuValue').textContent = `${cpuPct.toFixed(1)}%`
	setBar(document.getElementById('cpuBar'), cpuPct)
	document.getElementById('cpuDetail').textContent = stats.cpu?.model || ''

	const memPct = stats.memory?.usedPercent ?? 0
	document.getElementById('memValue').textContent = `${memPct.toFixed(1)}%`
	setBar(document.getElementById('memBar'), memPct)
	document.getElementById('memDetail').textContent = `${fmtBytes(stats.memory?.usedBytes)} / ${fmtBytes(stats.memory?.totalBytes)}`

	const gpuList = document.getElementById('gpuList')
	const gpus = stats.gpu?.gpus || []
	if (!gpus.length) {
		gpuList.innerHTML = `<p class="dl-muted">${stats.gpu?.note || 'No GPU detected'}</p>`
	} else {
		gpuList.innerHTML = ''
		for (const gpu of gpus) {
			const card = document.createElement('article')
			card.className = 'gpu-card'
			const util = gpu.utilPercent
			const utilLabel = util == null ? 'n/a' : `${Number(util).toFixed(0)}%`
			card.innerHTML = `
				<h3>${gpu.name || 'GPU'}</h3>
				<div class="meter-head"><span>Utilization</span><span class="value">${utilLabel}</span></div>
				<div class="bar"><div class="fill gpu" style="width:${util == null ? 0 : util}%"></div></div>
				<p class="dl-muted detail">
					${gpu.memUsedMb != null && gpu.memTotalMb != null ? `VRAM ${gpu.memUsedMb} / ${gpu.memTotalMb} MB` : gpu.memTotalMb != null ? `VRAM ${gpu.memTotalMb} MB` : 'VRAM n/a'}
					${gpu.tempC != null ? ` · ${gpu.tempC}°C` : ''}
				</p>
			`
			gpuList.appendChild(card)
		}
	}

	renderServices(stats.caseDisplay)
}

async function refresh() {
	try {
		render(await apiCommand('status'))
	} catch (err) {
		document.getElementById('meta').textContent = err.message
	}
}

async function runAction(command, params) {
	const msg = document.getElementById('caseActionMsg')
	msg.textContent = 'Working…'
	try {
		const result = await apiCommand(command, params)
		msg.textContent = result.message || result.error || 'Done'
		await refresh()
	} catch (err) {
		msg.textContent = err.message
	}
}

refresh()
setInterval(refresh, 2000)
