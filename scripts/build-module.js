'use strict'

const fs = require('fs/promises')
const path = require('path')
const { spawnSync } = require('child_process')
const tar = require('tar')

const APP_DIR = path.resolve(__dirname, '..')
const MODULE_DIR = path.join(APP_DIR, 'companion-module')
const OUTPUT_DIR = path.join(MODULE_DIR, 'pkg')

async function build() {
	const modulePackage = JSON.parse(await fs.readFile(path.join(MODULE_DIR, 'package.json'), 'utf8'))
	const manifestPath = path.join(MODULE_DIR, 'companion', 'manifest.json')
	const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'))
	const basePackagePath = path.join(APP_DIR, 'node_modules', '@companion-module', 'base', 'package.json')
	const basePackage = JSON.parse(await fs.readFile(basePackagePath, 'utf8'))

	await fs.rm(OUTPUT_DIR, { recursive: true, force: true })
	await fs.mkdir(OUTPUT_DIR, { recursive: true })
	const webpackCli = path.join(APP_DIR, 'node_modules', 'webpack-cli', 'bin', 'cli.js')
	const webpackConfig = path.join(MODULE_DIR, 'webpack.config.cjs')
	const result = spawnSync(process.execPath, [
		webpackCli,
		'--config', webpackConfig,
		'--env', `ROOT=${MODULE_DIR}`,
		'--env', 'MODULETYPE=connection',
	], { cwd: MODULE_DIR, stdio: 'inherit' })
	if (result.error) throw result.error
	if (result.status !== 0) throw new Error(`Companion module webpack build failed (${result.status})`)
	await fs.access(path.join(OUTPUT_DIR, 'main.js'))

	manifest.version = modulePackage.version
	manifest.runtime.api = 'nodejs-ipc'
	manifest.runtime.apiVersion = basePackage.version
	manifest.runtime.entrypoint = '../main.js'
	const outputCompanion = path.join(OUTPUT_DIR, 'companion')
	await fs.rm(outputCompanion, { recursive: true, force: true })
	await fs.cp(path.join(MODULE_DIR, 'companion'), outputCompanion, { recursive: true })
	await fs.writeFile(path.join(outputCompanion, 'manifest.json'), JSON.stringify(manifest, null, 2))
	await fs.writeFile(path.join(OUTPUT_DIR, 'package.json'), JSON.stringify({
		name: manifest.id,
		version: manifest.version,
		license: manifest.license,
		type: 'commonjs',
		dependencies: {},
	}, null, 2))

	const archiveName = `${manifest.id}-${manifest.version}.tgz`
	// Companion treats the first directory entry as the package root and then
	// looks for companion/manifest.json under it. Staging the folder and
	// archiving that folder (not its children) keeps the root entry first.
	const stageRoot = path.join(MODULE_DIR, '.stage')
	const stagePkg = path.join(stageRoot, manifest.id)
	await fs.rm(stageRoot, { recursive: true, force: true })
	await fs.mkdir(stagePkg, { recursive: true })
	await fs.cp(OUTPUT_DIR, stagePkg, { recursive: true })
	await tar.create({
		gzip: true,
		cwd: stageRoot,
		file: path.join(MODULE_DIR, archiveName),
		portable: true,
	}, [manifest.id])
	await fs.rm(stageRoot, { recursive: true, force: true })
	console.log(`Created Companion package: ${path.join(MODULE_DIR, archiveName)}`)
}

build().catch((err) => {
	console.error('Failed to build Companion module:', err)
	process.exitCode = 1
})
