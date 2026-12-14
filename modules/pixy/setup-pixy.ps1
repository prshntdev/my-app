$ErrorActionPreference = 'Stop'
$appDir = $PSScriptRoot
$venvPython = Join-Path $appDir '.venv\Scripts\python.exe'

if (-not (Test-Path -LiteralPath $venvPython)) {
	python -m venv (Join-Path $appDir '.venv')
}

& $venvPython -m pip install --upgrade pip
& $venvPython -m pip install -r (Join-Path $appDir 'requirements-pixy.txt')

Write-Host 'Pixy bridge dependencies are ready. Start the app with yarn start.'
