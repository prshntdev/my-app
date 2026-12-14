'use strict'

const APPS = [
	{ id: 'pixy', label: 'Pixy', glyph: 'P' },
	{ id: 'soundboard', label: 'Soundboard', glyph: 'S' },
	{ id: 'rgb-lights', label: 'Case RGB', glyph: 'R' },
	{ id: 'case-pusher', label: 'Case Temps', glyph: 'T' },
	{ id: 'system-monitor', label: 'Monitor', glyph: 'M' },
]

async function postCommand(plugin, command, params = {}) {
	const res = await fetch(`/api/${plugin}/command`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ command, ...params }),
		cache: 'no-store',
	})
	const data = await res.json().catch(() => ({}))
	if (!res.ok || data.success === false) throw new Error(data.error || `HTTP ${res.status}`)
	return data.result !== undefined ? data.result : data
}

function setMsg(text) {
	const el = document.getElementById('svcMsg')
	if (el) el.textContent = text || ''
}

function renderApps(modules) {
	const grid = document.getElementById('appGrid')
	const byId = new Map((modules || []).map((m) => [m.id, m]))
	grid.innerHTML = ''
	for (const app of APPS) {
		const mod = byId.get(app.id)
		const a = document.createElement('a')
		a.className = 'app-tile'
		a.href = (mod && mod.href) || `/apps/${app.id}/`
		const glyph = document.createElement('div')
		glyph.className = 'glyph'
		if (mod && mod.icon) {
			const src = String(mod.icon).replace(/^ui\//, '')
			glyph.innerHTML = `<img alt="" src="/apps/${app.id}/${src}">`
		} else {
			glyph.textContent = app.glyph
		}
		const name = document.createElement('p')
		name.className = 'name'
		name.textContent = (mod && mod.name) || app.label
		const state = document.createElement('div')
		state.className = 'state'
		const running = (mod && mod.status) === 'running'
		state.innerHTML = `<span class="dot ${running ? 'on' : 'off'}"></span>${running ? 'Ready' : (mod && mod.status) || 'offline'}`
		a.append(glyph, name, state)
		grid.appendChild(a)
	}
	if (!modules || !modules.length) {
		const p = document.createElement('p')
		p.className = 'dl-muted'
		p.textContent = 'No modules reported by host'
		grid.appendChild(p)
	}
}

function svcRow(id, title, running, onStart, onStop) {
	const row = document.createElement('div')
	row.className = 'svc-row'
	row.dataset.svc = id
	row.innerHTML = `
		<div class="svc-meta">
			<div class="svc-name">${title}</div>
			<div class="svc-status ${running ? 'on' : 'off'}">${running ? 'Running' : 'Stopped'}</div>
		</div>
		<div class="svc-actions">
			<button type="button" class="dl-btn dl-btn-primary" data-act="start"${running ? ' disabled' : ''}>Start</button>
			<button type="button" class="dl-btn" data-act="stop"${running ? '' : ' disabled'}>Stop</button>
		</div>
	`
	row.querySelector('[data-act="start"]').addEventListener('click', onStart)
	row.querySelector('[data-act="stop"]').addEventListener('click', onStop)
	return row
}

async function loadServices() {
	const root = document.getElementById('svcList')
	if (!root.dataset.busy) {
		root.innerHTML = '<p class="dl-muted">Checking services…</p>'
	}
	root.dataset.busy = '1'

	let caseStatus = {}
	let pixy = {}
	let pusher = {}
	try {
		caseStatus = await postCommand('system-monitor', 'getCaseStatus')
	} catch (_) {}
	try {
		pixy = await postCommand('pixy', 'status')
	} catch (_) {}
	try {
		pusher = await postCommand('case-pusher', 'status')
	} catch (_) {}

	const msi = caseStatus.runtime?.service || caseStatus.service || {}
	const gcb = caseStatus.runtime?.pusher || caseStatus.pusher || {}
	const msiRunning = String(msi.status || '').toLowerCase() === 'running'
	const gcbRunning = !!gcb.running
	const pixyRunning = pixy.bridgeRunning === true
	const pushRunning = !!pusher.running || !!pusher.pushing || String(pusher.status || '').toLowerCase() === 'running'
	root.innerHTML = ''
	delete root.dataset.busy

	root.appendChild(svcRow(
		'msi',
		'Case display service',
		msiRunning,
		async () => {
			setMsg('Starting case display service…')
			try {
				const r = await postCommand('system-monitor', 'startService', { service: 'MSI_Case_Service' })
				setMsg(r.message || r.error || 'Start requested')
			} catch (e) { setMsg(e.message) }
			await loadServices()
		},
		async () => {
			setMsg('Stopping case display service…')
			try {
				const r = await postCommand('system-monitor', 'stopService', { service: 'MSI_Case_Service' })
				setMsg(r.message || r.error || 'Stop requested')
			} catch (e) { setMsg(e.message) }
			await loadServices()
		}
	))

	root.appendChild(svcRow(
		'gcb',
		'GCB200 temp pusher',
		gcbRunning,
		async () => {
			setMsg('Start GCB200 from the Case Temps app (device must be selected first)')
			window.location.href = '/apps/case-pusher/'
		},
		async () => {
			setMsg('Stopping GCB200…')
			try {
				const r = await postCommand('system-monitor', 'stopPusher')
				setMsg(r.message || r.error || 'Stop requested')
			} catch (e) { setMsg(e.message) }
			await loadServices()
		}
	))

	root.appendChild(svcRow(
		'pixy',
		'Pixy camera bridge',
		pixyRunning,
		async () => {
			setMsg('Starting Pixy bridge…')
			try {
				const r = await postCommand('pixy', 'startBridge')
				setMsg(r.bridgeRunning ? 'Pixy bridge running' : (r.error || 'Start requested'))
			} catch (e) { setMsg(e.message) }
			await loadServices()
		},
		async () => {
			setMsg('Stopping Pixy bridge…')
			try {
				const r = await postCommand('pixy', 'stopBridge')
				setMsg(r.bridgeRunning === false ? 'Pixy bridge stopped' : (r.error || 'Stop requested'))
			} catch (e) { setMsg(e.message) }
			await loadServices()
		}
	))

	root.appendChild(svcRow(
		'case-push',
		'Case temp push (this host)',
		pushRunning,
		async () => {
			setMsg('Starting case temp push…')
			try {
				const r = await postCommand('case-pusher', 'startPush')
				setMsg(r.message || (r.running ? 'Pushing' : 'Start requested'))
			} catch (e) { setMsg(e.message) }
			await loadServices()
		},
		async () => {
			setMsg('Stopping case temp push…')
			try {
				const r = await postCommand('case-pusher', 'stopPush')
				setMsg(r.message || 'Stopped')
			} catch (e) { setMsg(e.message) }
			await loadServices()
		}
	))
}

async function loadApps() {
	const loadMsg = document.getElementById('loadMsg')
	try {
		const res = await fetch('/api/modules', { cache: 'no-store' })
		if (!res.ok) throw new Error(`Modules HTTP ${res.status}`)
		const data = await res.json()
		renderApps(Array.isArray(data.modules) ? data.modules : [])
	} catch (err) {
		const grid = document.getElementById('appGrid')
		grid.innerHTML = ''
		renderApps([])
		const p = document.createElement('p')
		p.className = 'dl-muted'
		p.textContent = `Could not load module list (${err.message}). Tiles still open by path.`
		grid.appendChild(p)
		if (loadMsg) loadMsg.remove()
	}
}

document.getElementById('btnRefreshSvc')?.addEventListener('click', () => {
	setMsg('')
	loadServices()
})

loadApps()
loadServices()
setInterval(() => {
	loadApps()
	loadServices()
}, 8000)
