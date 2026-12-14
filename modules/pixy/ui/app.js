'use strict'

const statusNode = document.getElementById('pixyStatus')
const cameraSelect = document.getElementById('pixyCameraSelect')
let gesturesOn = false

async function sendPixy(payload) {
	const response = await fetch('/api/pixy/command', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(payload),
	})
	const result = await response.json().catch(() => ({}))
	const body = result.result && typeof result.result === 'object' ? { ...result, ...result.result } : result
	if (!response.ok || result.success === false || body.ok === false) {
		throw new Error(result.error || body.error || `Pixy unavailable (HTTP ${response.status})`)
	}
	return body
}

function showStatus(result) {
	if (!statusNode) return
	statusNode.className = result?.ok === false ? 'dl-status-bad' : 'dl-status-ok'
	if (result?.bridgeRunning === false) {
		statusNode.textContent = 'Bridge stopped — start service from the Service tab'
		return
	}
	if (result?.ok === false) {
		statusNode.textContent = result.error || 'not connected'
		return
	}
	const values = []
	if (Number.isFinite(Number(result?.pan))) values.push(`Pan ${Number(result.pan).toFixed(0)}°`)
	if (Number.isFinite(Number(result?.tilt))) values.push(`Tilt ${Number(result.tilt).toFixed(0)}°`)
	if (Number.isFinite(Number(result?.zoom))) values.push(`Zoom ${Number(result.zoom).toFixed(0)}%`)
	statusNode.textContent = `Pixy ready${values.length ? ` · ${values.join(' · ')}` : ''}`
}

function fillDevices(payload) {
	const cameras = payload?.cameras || payload?.discovery?.cameras || []
	const selected = Number(payload?.cameraIndex ?? 0)
	const row = document.getElementById('deviceRow')
	row.innerHTML = ''
	const list = cameras.length ? cameras : [{ suggestedIndex: selected, name: 'PIXY', isPixy: true }]
	for (const cam of list.slice(0, 6)) {
		const btn = document.createElement('button')
		btn.type = 'button'
		btn.className = 'dl-device-tile' + (Number(cam.suggestedIndex) === selected ? ' is-active' : '')
		btn.innerHTML = `<span>${cam.isPixy ? 'PIXY' : 'CAM'}<br>#${cam.suggestedIndex}</span>`
		btn.title = cam.name || `Camera ${cam.suggestedIndex}`
		btn.addEventListener('click', async () => {
			try {
				const result = await sendPixy({ command: 'selectCamera', cameraIndex: Number(cam.suggestedIndex) })
				showStatus(result)
				fillDevices(result)
			} catch (err) {
				showStatus({ ok: false, error: err.message })
			}
		})
		row.appendChild(btn)
	}
	const add = document.createElement('button')
	add.type = 'button'
	add.className = 'dl-device-tile add'
	add.textContent = '+'
	add.title = 'Refresh devices'
	add.addEventListener('click', () => refreshDevices())
	row.appendChild(add)

	if (cameraSelect) {
		cameraSelect.innerHTML = ''
		for (const cam of list) {
			const opt = document.createElement('option')
			opt.value = String(cam.suggestedIndex)
			opt.textContent = `${cam.isPixy ? '★ ' : ''}${cam.name} (index ${cam.suggestedIndex})`
			if (Number(cam.suggestedIndex) === selected) opt.selected = true
			cameraSelect.appendChild(opt)
		}
	}
	const meta = document.getElementById('pixyBridgeMeta')
	if (meta) meta.textContent = `Bridge ${payload?.bridgeRunning ? 'running' : 'stopped'} · camera ${selected}`
	const note = document.getElementById('discoverNote')
	if (note && (payload?.note || payload?.discovery?.note)) note.textContent = payload.note || payload.discovery.note
}

async function refreshDevices() {
	try {
		const result = await sendPixy({ command: 'listDevices' })
		fillDevices(result)
		showStatus({ ok: true, bridgeRunning: result.bridgeRunning, ...result })
		if (result.bridgeRunning) {
			const status = await sendPixy({ command: 'status' }).catch((e) => ({ ok: false, error: e.message, bridgeRunning: true }))
			showStatus(status)
			fillDevices({ ...result, ...status })
		}
	} catch (error) {
		showStatus({ ok: false, error: error.message })
	}
}

document.querySelectorAll('.dl-tab').forEach((tab) => {
	tab.addEventListener('click', () => {
		document.querySelectorAll('.dl-tab').forEach((t) => t.classList.remove('is-active'))
		tab.classList.add('is-active')
		for (const id of ['view', 'service', 'assist']) {
			const el = document.getElementById(`panel-${id}`)
			if (el) el.hidden = tab.dataset.panel !== id
		}
	})
})

document.querySelectorAll('#modeSeg button').forEach((btn) => {
	btn.addEventListener('click', async () => {
		document.querySelectorAll('#modeSeg button').forEach((b) => b.classList.remove('is-active'))
		btn.classList.add('is-active')
		try {
			showStatus(await sendPixy({ command: 'mode', mode: btn.dataset.mode }))
		} catch (err) {
			showStatus({ ok: false, error: err.message })
		}
	})
})

document.getElementById('pixyRefreshDevices')?.addEventListener('click', () => refreshDevices())
document.getElementById('previewRefresh')?.addEventListener('click', () => refreshDevices())
document.getElementById('pixyApplyCamera')?.addEventListener('click', async () => {
	try {
		const result = await sendPixy({ command: 'selectCamera', cameraIndex: Number(cameraSelect.value) })
		showStatus(result)
		fillDevices(result)
	} catch (error) {
		showStatus({ ok: false, error: error.message })
	}
})
document.getElementById('pixyStartBridge')?.addEventListener('click', async () => {
	try {
		const result = await sendPixy({ command: 'startBridge', cameraIndex: Number(cameraSelect.value) })
		showStatus(result)
		fillDevices(result)
	} catch (error) {
		showStatus({ ok: false, error: error.message })
	}
})
async function stopBridge() {
	try {
		showStatus(await sendPixy({ command: 'stopBridge' }))
	} catch (error) {
		showStatus({ ok: false, error: error.message })
	}
}
document.getElementById('pixyStopBridge')?.addEventListener('click', stopBridge)
document.getElementById('toolbarStopBridge')?.addEventListener('click', stopBridge)

document.querySelectorAll('[data-pixy-move]').forEach((button) => {
	const stop = () => sendPixy({ command: 'stop' }).catch(() => {})
	button.addEventListener('pointerdown', (event) => {
		event.preventDefault()
		button.setPointerCapture?.(event.pointerId)
		sendPixy({ command: 'move', direction: button.dataset.pixyMove, speed: 40 }).catch((error) => showStatus({ ok: false, error: error.message }))
	})
	button.addEventListener('pointerup', stop)
	button.addEventListener('pointercancel', stop)
	button.addEventListener('lostpointercapture', stop)
})

document.querySelectorAll('[data-pixy-control]').forEach((button) => {
	button.addEventListener('click', async () => {
		const control = button.dataset.pixyControl
		try {
			if (control === 'stop' || control === 'center') showStatus(await sendPixy({ command: control }))
			else if (control === 'audio') showStatus(await sendPixy({ command: 'audio', mode: document.getElementById('pixyAudio').value }))
			else if (control === 'gesture') {
				gesturesOn = !gesturesOn
				showStatus(await sendPixy({ command: 'gesture', state: gesturesOn ? 'on' : 'off' }))
				button.textContent = gesturesOn ? 'Turn gestures off' : 'Turn gestures on'
			} else if (control === 'autoprivacy') {
				showStatus(await sendPixy({ command: 'autoPrivacy', seconds: document.getElementById('pixyAutoPrivacy').value }))
			}
		} catch (error) {
			showStatus({ ok: false, error: error.message })
		}
	})
})

refreshDevices()
setInterval(async () => {
	try {
		showStatus(await sendPixy({ command: 'status' }))
	} catch (_) {}
}, 5000)
