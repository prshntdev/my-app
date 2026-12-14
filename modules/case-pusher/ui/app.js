'use strict'

let config = { devices: [], intervalMs: 1000, stopGcb200OnStart: true }
let discovered = { devices: [] }
const protocols = []

async function api(command, params = {}) {
	const res = await fetch('/api/case-pusher/command', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ command, ...params }),
	})
	const data = await res.json()
	if (!res.ok || data.success === false) throw new Error(data.error || 'failed')
	return data.result !== undefined ? data.result : data
}

function msg(text) {
	document.getElementById('msg').textContent = text || ''
}

function renderDevices() {
	const root = document.getElementById('deviceTable')
	root.innerHTML = ''
	const rows = config.devices || []
	if (!rows.length) {
		root.innerHTML = '<p class="dl-muted">No saved devices — refresh and add from discovery, or add custom.</p>'
		return
	}
	for (const [index, device] of rows.entries()) {
		const card = document.createElement('article')
		card.className = 'device'
		const protoOpts = (protocols.length ? protocols : [
			{ id: 'gcb200_serial_a9', name: 'GCB200 serial 0xA9' },
			{ id: 'jonsbo_hid_64', name: 'JONSBO HID 64' },
			{ id: 'custom_serial', name: 'Custom serial' },
			{ id: 'custom_hid', name: 'Custom HID' },
		]).map((p) => `<option value="${p.id}" ${device.protocol === p.id ? 'selected' : ''}>${p.name || p.id}</option>`).join('')
		card.innerHTML = `
			<div class="device-head">
				<label><input type="checkbox" data-k="enabled" ${device.enabled ? 'checked' : ''}> Enabled</label>
				<input data-k="label" value="${device.label || device.id || ''}" placeholder="Label">
				<button type="button" data-act="remove">Remove</button>
			</div>
			<div class="grid">
				<label>ID<input data-k="id" value="${device.id || ''}"></label>
				<label>Transport
					<select data-k="transport">
						<option value="serial" ${device.transport === 'serial' ? 'selected' : ''}>serial</option>
						<option value="hid" ${device.transport === 'hid' ? 'selected' : ''}>hid</option>
					</select>
				</label>
				<label>Path / COM<input data-k="path" value="${device.path || ''}" placeholder="COM3 or HID path"></label>
				<label>Protocol<select data-k="protocol">${protoOpts}</select></label>
				<label>Baud<input data-k="baud" type="number" value="${device.baud || 115200}"></label>
				<label>Report ID<input data-k="reportId" type="number" value="${device.reportId || 0}"></label>
			</div>
		`
		card.querySelectorAll('[data-k]').forEach((el) => {
			el.addEventListener('change', () => {
				const key = el.getAttribute('data-k')
				if (el.type === 'checkbox') device[key] = el.checked
				else if (el.type === 'number') device[key] = Number(el.value)
				else device[key] = el.value
			})
		})
		card.querySelector('[data-act="remove"]').addEventListener('click', () => {
			config.devices.splice(index, 1)
			renderDevices()
		})
		root.appendChild(card)
	}

	// discovery quick-add
	const discoveredSerial = (discovered.serial || discovered.devices || []).filter((d) => d.transport === 'serial' || d.path)
	if (discoveredSerial.length) {
		const box = document.createElement('div')
		box.className = 'device'
		box.innerHTML = `<strong>Discovered serial</strong>`
		for (const d of discovered.serial || []) {
			const b = document.createElement('button')
			b.type = 'button'
			b.textContent = `${d.likelyGcb200 ? '★ ' : ''}${d.path} — ${d.name || ''}`
			b.addEventListener('click', () => {
				config.devices.push({
					id: d.id || `serial-${d.path}`,
					label: d.name || d.path,
					enabled: true,
					transport: 'serial',
					path: d.path,
					protocol: 'gcb200_serial_a9',
					baud: 115200,
					reportId: 0,
					map: { cpuTemp: 'cpuTemp', gpuTemp: 'gpuTemp', cpuLoad: 'cpuLoad', gpuLoad: 'gpuLoad' },
				})
				renderDevices()
			})
			box.appendChild(document.createElement('br'))
			box.appendChild(b)
		}
		root.appendChild(box)
	}
}

async function refresh() {
	const [status, list] = await Promise.all([api('status'), api('listDevices')])
	config = status.config || config
	discovered = list
	protocols.splice(0, protocols.length, ...(status.protocols || []))
	document.getElementById('statusLine').textContent = status.pushing ? 'Pushing…' : 'Idle'
	document.getElementById('statusLine').className = 'status ' + (status.pushing ? 'dl-status-ok' : '')
	renderDevices()
	if (status.lastPush) {
		document.getElementById('lastPacket').textContent = JSON.stringify(status.lastPush, null, 2)
	}
}

document.getElementById('btnRefresh').addEventListener('click', () => refresh().then(() => msg('Devices refreshed')).catch((e) => msg(e.message)))
document.getElementById('btnStopGcb').addEventListener('click', () => api('stopGcb200').then((r) => msg(r.message || 'stopped')).catch((e) => msg(e.message)))
document.getElementById('btnTest').addEventListener('click', () => api('testOnce', { stopGcb200: true }).then((r) => {
	document.getElementById('lastPacket').textContent = JSON.stringify(r, null, 2)
	msg('Test sent')
}).catch((e) => msg(e.message)))
document.getElementById('btnStart').addEventListener('click', () => api('saveConfig', { config }).then(() => api('startPush')).then((r) => msg(r.message)).then(refresh).catch((e) => msg(e.message)))
document.getElementById('btnStop').addEventListener('click', () => api('stopPush').then((r) => msg(r.message)).then(refresh).catch((e) => msg(e.message)))
document.getElementById('btnSave').addEventListener('click', () => api('saveConfig', { config }).then(() => msg('Saved devices.json')).catch((e) => msg(e.message)))
document.getElementById('btnAddCustom').addEventListener('click', () => {
	config.devices.push({
		id: `device-${Date.now()}`,
		label: 'Custom device',
		enabled: true,
		transport: 'serial',
		path: 'COM3',
		protocol: 'gcb200_serial_a9',
		baud: 115200,
		reportId: 0,
		map: { cpuTemp: 'cpuTemp', gpuTemp: 'gpuTemp', cpuLoad: 'cpuLoad', gpuLoad: 'gpuLoad' },
	})
	renderDevices()
})

// restyle page with shared language classes if plain markup
document.body.classList.add('dl-app')
refresh().catch((e) => msg(e.message))
