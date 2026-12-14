const statusNode = document.getElementById('pixyStatus')
let gesturesOn = false

async function sendPixy(command) {
	const response = await fetch('/api/pixy/control', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(command),
	})
	const result = await response.json()
	if (!response.ok || result.success === false || result.ok === false) throw new Error(result.error || 'Pixy bridge unavailable')
	showStatus(result)
	return result
}

function showStatus(result) {
	if (!statusNode) return
	statusNode.dataset.state = result?.ok === false ? 'error' : 'connected'
	if (result?.ok === false) {
		statusNode.textContent = `Pixy bridge: ${result.error || 'not connected'}`
		return
	}
	const values = []
	if (Number.isFinite(Number(result?.pan))) values.push(`Pan ${Number(result.pan).toFixed(0)}°`)
	if (Number.isFinite(Number(result?.tilt))) values.push(`Tilt ${Number(result.tilt).toFixed(0)}°`)
	if (Number.isFinite(Number(result?.zoom))) values.push(`Zoom ${Number(result.zoom).toFixed(0)}%`)
	statusNode.textContent = `Pixy bridge connected${values.length ? ` · ${values.join(' · ')}` : ''}`
}

async function refreshStatus() {
	try {
		const response = await fetch('/api/pixy/status', { cache: 'no-store' })
		const result = await response.json()
		if (!response.ok || result.success === false) throw new Error(result.error || 'Pixy bridge unavailable')
		showStatus(result)
	} catch (error) {
		showStatus({ ok: false, error: error.message })
	}
}

document.querySelectorAll('[data-pixy-move]').forEach((button) => {
	const stop = () => sendPixy({ command: 'stop' }).catch((error) => showStatus({ ok: false, error: error.message }))
	button.addEventListener('pointerdown', (event) => {
		e.preventDefault()
		button.setPointerCapture?.(event.pointerId)
		sendPixy({ command: 'move', direction: button.dataset.pixyMove, speed: 40 }).catch((error) => showStatus({ ok: false, error: error.message }))
	})
	button.addEventListener('pointerup', stop)
	button.addEventListener('pointercancel', stop)
	button.addEventListener('lostpointercapture', stop)
	button.addEventListener('click', (event) => {
		if (event.detail !== 0) return
		sendPixy({ command: 'move', direction: button.dataset.pixyMove, speed: 40 })
			.then(() => setTimeout(stop, 250))
			.catch((error) => showStatus({ ok: false, error: error.message }))
	})
})

document.querySelectorAll('[data-pixy-control]').forEach((button) => {
	button.addEventListener('click', async () => {
		const control = button.dataset.pixyControl
		try {
			if (control === 'stop' || control === 'center') await sendPixy({ command: control })
			else if (control === 'mode') await sendPixy({ command: 'mode', mode: document.getElementById('pixyMode').value })
			else if (control === 'gesture') {
				gesturesOn = !gesturesOn
				await sendPixy({ command: 'gesture', state: gesturesOn ? 'on' : 'off' })
				button.textContent = gesturesOn ? 'Turn gestures off' : 'Turn gestures on'
			} else if (control === 'audio') {
				await sendPixy({ command: 'audio', mode: document.getElementById('pixyAudio').value })
			} else if (control === 'autoprivacy') {
				await sendPixy({ command: 'autoPrivacy', seconds: document.getElementById('pixyAutoPrivacy').value })
			}
		} catch (error) {
			showStatus({ ok: false, error: error.message })
		}
	})
})

refreshStatus()
setInterval(refreshStatus, 5000)
