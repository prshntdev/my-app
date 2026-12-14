'use strict'

const path = require('path')

module.exports = (env = {}) => {
	const root = path.resolve(env.ROOT || __dirname)
	const pkg = require(path.join(root, 'package.json'))
	return {
		mode: env.dev ? 'development' : 'production',
		entry: path.resolve(root, pkg.main || 'main.js'),
		target: 'node',
		experiments: { topLevelAwait: true },
		output: {
			path: path.join(root, 'pkg'),
			filename: 'main.js',
			library: { type: 'commonjs2' },
		},
	}
}
