'use strict'

function getConfigFields() {
	return [
		{
			type: 'textinput',
			id: 'host',
			label: 'Soundboard host',
			width: 8,
			default: '127.0.0.1',
			tooltip: 'Host running the standalone acCompaniment soundboard.',
		},
		{
			type: 'number',
			id: 'websocketPort',
			label: 'Soundboard WebSocket port',
			width: 4,
			default: 8877,
			min: 1,
			max: 65535,
			step: 1,
		},
	]
}

module.exports = { getConfigFields }
