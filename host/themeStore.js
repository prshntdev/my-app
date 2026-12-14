'use strict'

const fs = require('fs')
const path = require('path')

function createThemeStore(sharedThemeDir) {
	const themePath = path.join(sharedThemeDir, 'theme.json')
	const cssPath = path.join(sharedThemeDir, 'design-language.css')

	function readTheme() {
		return JSON.parse(fs.readFileSync(themePath, 'utf8'))
	}

	function writeTheme(next) {
		const current = readTheme()
		const merged = {
			...current,
			...next,
			colors: { ...(current.colors || {}), ...((next && next.colors) || {}) },
			radius: { ...(current.radius || {}), ...((next && next.radius) || {}) },
			layout: { ...(current.layout || {}), ...((next && next.layout) || {}) },
			version: Number(current.version || 1) + 1,
		}
		fs.writeFileSync(themePath, JSON.stringify(merged, null, 2))
		writeCssFromTheme(merged)
		return merged
	}

	function writeCssFromTheme(theme) {
		const c = theme.colors || {}
		const r = theme.radius || {}
		const lines = [
			'/* Auto-generated from theme.json — do not hand-edit permanently */',
			':root {',
			`\t--dl-bg0: ${c.bg0 || '#0b0d10'};`,
			`\t--dl-bg1: ${c.bg1 || '#12151a'};`,
			`\t--dl-bg2: ${c.bg2 || '#1a1f27'};`,
			`\t--dl-bg3: ${c.bg3 || '#232a34'};`,
			`\t--dl-border: ${c.border || '#2c3440'};`,
			`\t--dl-ink: ${c.ink || '#f2f5f8'};`,
			`\t--dl-muted: ${c.muted || '#8b97a8'};`,
			`\t--dl-accent: ${c.accent || '#2f7bff'};`,
			`\t--dl-accent-soft: ${c.accentSoft || '#1a4fbf'};`,
			`\t--dl-ok: ${c.ok || '#3dd68c'};`,
			`\t--dl-warn: ${c.warn || '#f0b429'};`,
			`\t--dl-danger: ${c.danger || '#ff5c5c'};`,
			`\t--dl-radius-sm: ${r.sm || '8px'};`,
			`\t--dl-radius-md: ${r.md || '12px'};`,
			`\t--dl-radius-lg: ${r.lg || '16px'};`,
			`\t--dl-radius-xl: ${r.xl || '22px'};`,
			`\t--dl-font: ${theme.font || '"Segoe UI", "Trebuchet MS", sans-serif'};`,
			`\t--dl-sidebar: ${(theme.layout && theme.layout.sidebarWidth) || '320px'};`,
			`\t--dl-device-tile: ${(theme.layout && theme.layout.deviceTile) || '72px'};`,
			'}',
			'',
		]
		// Keep structural classes from design-language.css by rewriting only :root —
		// full file is maintained separately; this updates a generated overlay.
		const overlayPath = path.join(sharedThemeDir, 'theme.generated.css')
		fs.writeFileSync(overlayPath, lines.join('\n'))
		return overlayPath
	}

	// ensure generated overlay exists
	try {
		writeCssFromTheme(readTheme())
	} catch (_) {}

	return { readTheme, writeTheme, themePath, cssPath }
}

module.exports = { createThemeStore }
