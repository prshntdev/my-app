'use strict'

class RemoteAppClient {
	constructor(instance, config) {
		this.instance = instance
		this.config = config
		this.socket = null
		this.retryTimer = null
		this.closed = false
	}

	start() {
		this.closed = false
		this._connect()
	}

	_connect() {
		if (this.closed) return
		const host = String(this.config.host || '127.0.0.1').trim().replace(/^wss?:\/\//i, '').replace(/\/$/, '')
		const port = Number(this.config.websocketPort) || 8877
		const url = `ws://${host}:${port}`
		try {
			if (typeof WebSocket !== 'function') throw new Error('This Companion runtime does not provide a WebSocket client')
			this.socket = new WebSocket(url)
			this.socket.addEventListener('open', () => {
				this.instance.log('info', `Connected to soundboard at ${url}`)
				this.instance.updateStatus(this.instance.statusOk, 'Connected')
			})
			this.socket.addEventListener('message', (event) => this._handleMessage(event.data))
			this.socket.addEventListener('error', () => {
				this.instance.log('warn', `Soundboard connection error at ${url}`)
			})
			this.socket.addEventListener('close', () => {
				this.socket = null
				if (!this.closed) {
					this.instance.updateStatus(this.instance.statusConnecting, `Waiting for soundboard at ${url}`)
					this.retryTimer = setTimeout(() => this._connect(), 2000)
					this.retryTimer.unref?.()
				}
			})
		} catch (err) {
			this.instance.log('warn', `Cannot connect to soundboard: ${err.message}`)
			this.retryTimer = setTimeout(() => this._connect(), 3000)
			this.retryTimer.unref?.()
		}
	}

	_handleMessage(raw) {
		try {
			const message = JSON.parse(typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8'))
			this.instance.handleRemoteMessage(message)
		} catch (err) {
			this.instance.log('warn', `Ignoring invalid soundboard message: ${err.message}`)
		}
	}

	send(type, payload = {}) {
		if (!this.socket || this.socket.readyState !== 1) {
			this.instance.log('warn', 'Host is not connected')
			return false
		}
		this.socket.send(JSON.stringify({ type, payload }))
		return true
	}

	/** Target a loaded host plugin by contract: plugin id + command name. */
	sendPluginCommand(plugin, command, params = {}) {
		return this.send('plugin_command', { plugin, command, ...params })
	}

	stop() {
		this.closed = true
		if (this.retryTimer) clearTimeout(this.retryTimer)
		this.retryTimer = null
		if (this.socket) {
			const socket = this.socket
			this.socket = null
			socket.close()
		}
	}
}

module.exports = { RemoteAppClient }
