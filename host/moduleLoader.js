'use strict'

const fs = require('fs')
const path = require('path')

/**
 * Loads folder plugins that declare a module.json contract.
 * Each module may expose: start, stop, handleCommand, registerHttp, getWsHandlers, getStatus.
 */
function createModuleLoader({ modulesDir, log = console.log }) {
	/** @type {Map<string, object>} */
	const modules = new Map()

	function readManifest(moduleDir) {
		const manifestPath = path.join(moduleDir, 'module.json')
		if (!fs.existsSync(manifestPath)) return null
		const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
		if (!raw.id || typeof raw.id !== 'string') throw new Error(`Invalid module.json in ${moduleDir}: missing id`)
		if (!/^[a-z0-9][a-z0-9_-]*$/i.test(raw.id)) throw new Error(`Invalid module id "${raw.id}"`)
		return {
			id: raw.id,
			name: raw.name || raw.id,
			version: raw.version || '0.0.0',
			description: raw.description || '',
			icon: raw.icon || null,
			ui: raw.ui || null,
			commands: Array.isArray(raw.commands) ? raw.commands : [],
			events: Array.isArray(raw.events) ? raw.events : [],
			companion: raw.companion || null,
			enabled: raw.enabled !== false,
		}
	}

	function commandAllowed(manifest, commandName) {
		if (!manifest.commands.length) return true
		return manifest.commands.some((c) => (typeof c === 'string' ? c : c.name) === commandName)
	}

	async function loadAll(createContext) {
		if (!fs.existsSync(modulesDir)) {
			log('warn', `Modules directory missing: ${modulesDir}`)
			return modules
		}

		const entries = fs.readdirSync(modulesDir, { withFileTypes: true })
		for (const entry of entries) {
			if (!entry.isDirectory()) continue
			const moduleDir = path.join(modulesDir, entry.name)
			let manifest
			try {
				manifest = readManifest(moduleDir)
			} catch (err) {
				log('error', `Failed to read module in ${entry.name}:`, err.message)
				continue
			}
			if (!manifest) continue
			if (!manifest.enabled) {
				log('info', `Skipping disabled module: ${manifest.id}`)
				continue
			}
			if (modules.has(manifest.id)) {
				log('error', `Duplicate module id "${manifest.id}", skipping ${entry.name}`)
				continue
			}

			const entryPath = path.join(moduleDir, 'index.js')
			if (!fs.existsSync(entryPath)) {
				log('error', `Module ${manifest.id} has no index.js`)
				continue
			}

			let impl
			try {
				impl = require(entryPath)
			} catch (err) {
				log('error', `Failed to require module ${manifest.id}:`, err)
				continue
			}

			const record = {
				manifest,
				moduleDir,
				impl: impl && typeof impl === 'object' ? impl : {},
				status: 'loaded',
				error: null,
			}
			modules.set(manifest.id, record)

			const ctx = createContext(record)
			record.ctx = ctx
			if (typeof record.impl.start === 'function') {
				try {
					await record.impl.start(ctx)
					record.status = 'running'
				} catch (err) {
					record.status = 'error'
					record.error = err.message || String(err)
					log('error', `Module ${manifest.id} failed to start:`, err)
				}
			} else {
				record.status = 'running'
			}
			log('info', `Module loaded: ${manifest.id} (${manifest.name}) [${record.status}]`)
		}
		return modules
	}

	function list() {
		return [...modules.values()].map((m) => ({
			id: m.manifest.id,
			name: m.manifest.name,
			version: m.manifest.version,
			description: m.manifest.description,
			icon: m.manifest.icon,
			ui: m.manifest.ui,
			commands: m.manifest.commands,
			events: m.manifest.events,
			companion: m.manifest.companion,
			status: m.status,
			error: m.error,
			href: m.manifest.ui ? `/apps/${m.manifest.id}/` : null,
		}))
	}

	function get(id) {
		return modules.get(id) || null
	}

	async function handleCommand(pluginId, command, params = {}) {
		const record = modules.get(pluginId)
		if (!record) {
			const err = new Error(`Unknown plugin: ${pluginId}`)
			err.status = 404
			throw err
		}
		if (record.status !== 'running') {
			const err = new Error(`Plugin ${pluginId} is not running${record.error ? `: ${record.error}` : ''}`)
			err.status = 503
			throw err
		}
		if (!commandAllowed(record.manifest, command)) {
			const err = new Error(`Command "${command}" is not declared by plugin ${pluginId}`)
			err.status = 400
			throw err
		}
		if (typeof record.impl.handleCommand !== 'function') {
			const err = new Error(`Plugin ${pluginId} does not handle commands`)
			err.status = 501
			throw err
		}
		return record.impl.handleCommand(command, params, record.ctx)
	}

	function mergeWsHandlers() {
		const merged = {}
		for (const record of modules.values()) {
			if (typeof record.impl.getWsHandlers !== 'function') continue
			const handlers = record.impl.getWsHandlers(record.ctx) || {}
			for (const [key, value] of Object.entries(handlers)) {
				if (merged[key] != null && typeof value === 'function' && typeof merged[key] === 'function') {
					const prev = merged[key]
					merged[key] = (...args) => {
						const a = prev(...args)
						const b = value(...args)
						return b !== undefined ? b : a
					}
				} else {
					merged[key] = value
				}
			}
		}
		return merged
	}

	async function stopAll() {
		for (const record of [...modules.values()].reverse()) {
			if (typeof record.impl.stop === 'function') {
				try {
					await record.impl.stop(record.ctx)
				} catch (err) {
					log('warn', `Module ${record.manifest.id} stop failed:`, err.message)
				}
			}
			record.status = 'stopped'
		}
	}

	return { loadAll, list, get, handleCommand, mergeWsHandlers, stopAll, modules }
}

module.exports = { createModuleLoader }
