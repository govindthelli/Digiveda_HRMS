param(
  [string]$PythonBin = ''
)

$ErrorActionPreference = 'Stop'

$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$venvPath = Join-Path $projectRoot '.venv-paddleocr'
$requirementsPath = Join-Path $projectRoot 'requirements-ocr.txt'

if (-not (Test-Path $requirementsPath)) {
  throw "OCR requirements file not found at $requirementsPath"
}

if (-not $PythonBin) {
  $python311 = & py -3.11 -c "import sys; print(sys.executable)" 2>$null
  if ($LASTEXITCODE -eq 0 -and $python311) {
    $PythonBin = $python311.Trim()
  } elseif (Get-Command python -ErrorAction SilentlyContinue) {
    $PythonBin = (Get-Command python).Source
  } else {
    throw 'Python 3.11+ is required to bootstrap PaddleOCR'
  }
}

Write-Host "Using Python: $PythonBin"
& $PythonBin -m venv $venvPath

$venvPython = Join-Path $venvPath 'Scripts/python.exe'
if (-not (Test-Path $venvPython)) {
  throw "Virtualenv Python not found at $venvPython"
}

& $venvPython -m pip install --upgrade pip
& $venvPython -m pip install --require-hashes --no-deps -r $requirementsPath

Write-Host "PaddleOCR environment ready at $venvPath"
