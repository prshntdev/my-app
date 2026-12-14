'use strict'

const selected = new Set()

async function api(command, params = {}) {
	const res = await fetch('/api/rgb-lights/command', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ command, ...params }),
	})
	const data = await res.json()
	if (!res.ok || data.success === false) throw new Error(data.error || 'request failed')
	return data.result !== undefined ? data.result : data
}

function setOrb(color, brightness) {
	const orb = document.getElementById('orb')
	const bri = Math.max(0, Math.min(100, Number(brightness) || 0)) / 100
	orb.style.background = `radial-gradient(circle at 35% 30%, #fff8, transparent 40%), ${color}`
	orb.style.opacity = String(0.25 + bri * 0.75)
	orb.style.boxShadow = `0 0 ${40 + bri * 60}px color-mix(in srgb, ${color} 45%, transparent)`
	document.getElementById('orbLabel').textContent = bri <= 0.01 ? 'Lights off' : `Preview ${color} · ${Math.round(bri * 100)}%`
}

function renderDevices(devices = []) {
	const row = document.getElementById('deviceRow')
	row.innerHTML = ''
	for (const d of devices) {
		const btn = document.createElement('button')
		btn.type = 'button'
		btn.className = 'dl-device-tile' + (selected.has(d.id) ? ' is-active' : '')
		btn.title = d.name
		btn.innerHTML = `<span>${d.kind === 'openrgb' ? 'ORGB' : 'ARGB'}<br>${(d.name || '').slice(0, 18)}</span>`
		btn.addEventListener('click', () => {
			if (selected.has(d.id)) selected.delete(d.id)
			else selected.add(d.id)
			btn.classList.toggle('is-active')
		})
		row.appendChild(btn)
		if (d.id === 'openrgb:all' && d.available !== false) selected.add(d.id)
	}
	if (!devices.length) {
		row.innerHTML = '<p class="dl-muted">No RGB devices found yet</p>'
	}
}

function renderPresets(presets = []) {
	const root = document.getElementById('presets')
	root.innerHTML = ''
	for (const p of presets) {
		const el = document.createElement('button')
		el.type = 'button'
		el.className = 'preset'
		el.innerHTML = `<span class="swatch" style="background:${p.color}"></span><span>${p.name}</span>`
		el.addEventListener('click', () => {
			document.getElementById('color').value = p.color
			document.getElementById('brightness').value = p.brightness
			document.getElementById('briLabel').textContent = p.brightness
			setOrb(p.color, p.brightness)
		})
		root.appendChild(el)
	}
}

document.querySelectorAll('.dl-tab').forEach((tab) => {
	tab.addEventListener('click', () => {
		document.querySelectorAll('.dl-tab').forEach((t) => t.classList.remove('is-active'))
		tab.classList.add('is-active')
		for (const id of ['color', 'presets', 'theme']) {
			document.getElementById(`tab-${id}`).hidden = tab.dataset.tab !== id
		}
	})
})

document.getElementById('brightness').addEventListener('input', (e) => {
	document.getElementById('briLabel').textContent = e.target.value
	setOrb(document.getElementById('color').value, e.target.value)
})
document.getElementById('color').addEventListener('input', (e) => {
	setOrb(e.target.value, document.getElementById('brightness').value)
})

document.getElementById('btnApply').addEventListener('click', async () => {
	const msg = document.getElementById('msg')
	try {
		const result = await api('apply', {
			color: document.getElementById('color').value,
			brightness: Number(document.getElementById('brightness').value),
			mode: document.getElementById('mode').value,
			deviceIds: [...selected],
		})
		msg.textContent = result.ok ? 'Applied via OpenRGB' : (result.result?.hint || result.result?.error || 'Saved locally; OpenRGB not connected')
		setOrb(result.color, result.brightness)
	} catch (err) {
		msg.textContent = err.message
	}
})

document.getElementById('btnSave').addEventListener('click', async () => {
	const msg = document.getElementById('msg')
	try {
		await api('saveConfig', {
			config: {
				color: document.getElementById('color').value,
				brightness: Number(document.getElementById('brightness').value),
				mode: document.getElementById('mode').value,
				selectedDeviceIds: [...selected],
			},
		})
		msg.textContent = 'Saved'
	} catch (err) {
		msg.textContent = err.message
	}
})

document.getElementById('btnOff').addEventListener('click', async () => {
	try {
		await api('stop')
		document.getElementById('brightness').value = 0
		document.getElementById('briLabel').textContent = '0'
		setOrb('#000000', 0)
		document.getElementById('msg').textContent = 'Off requested'
	} catch (err) {
		document.getElementById('msg').textContent = err.message
	}
})

document.getElementById('btnSaveTheme').addEventListener('click', async () => {
	const accent = document.getElementById('themeAccent').value
	const res = await fetch('/api/theme', {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ colors: { accent, deviceRing: accent } }),
	})
	const data = await res.json()
	document.getElementById('msg').textContent = data.success ? 'Theme saved for all apps — reload pages' : (data.error || 'Theme save failed')
	document.documentElement.style.setProperty('--dl-accent', accent)
})

async function boot() {
	const [status, devices] = await Promise.all([api('status'), api('listDevices')])
	const cfg = status.config || {}
	document.getElementById('color').value = cfg.color || '#2f7bff'
	document.getElementById('brightness').value = cfg.brightness ?? 80
	document.getElementById('briLabel').textContent = String(cfg.brightness ?? 80)
	document.getElementById('mode').value = cfg.mode || 'static'
	;(cfg.selectedDeviceIds || []).forEach((id) => selected.add(id))
	renderDevices(devices.devices || [])
	renderPresets(cfg.presets || [])
	setOrb(cfg.color || '#2f7bff', cfg.brightness ?? 80)
	const theme = await fetch('/api/theme').then((r) => r.json()).catch(() => null)
	if (theme?.theme?.colors?.accent) document.getElementById('themeAccent').value = theme.theme.colors.accent
	document.getElementById('msg').textContent = status.openrgb?.ok
		? 'OpenRGB connected'
		: 'OpenRGB not running — colors still save; start OpenRGB SDK to apply to hardware'
}

boot().catch((err) => {
	document.getElementById('msg').textContent = err.message
})
