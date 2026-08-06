param(
  [string]$OllamaBin = "ollama",
  [string]$ModelId = "llama3.1:8b"
)

$ErrorActionPreference = "Stop"

function Test-OllamaAvailable {
  param([string]$Bin)
  try {
    & $Bin --version | Out-Null
    return $true
  } catch {
    return $false
  }
}

function Resolve-OllamaBin {
  param([string]$Bin)

  $candidates = @($Bin)
  if ($env:LOCALAPPDATA) {
    $candidates += (Join-Path $env:LOCALAPPDATA "Programs\\Ollama\\ollama.exe")
  }
  if ($env:ProgramFiles) {
    $candidates += (Join-Path $env:ProgramFiles "Ollama\\ollama.exe")
  }
  if (${env:ProgramFiles(x86)}) {
    $candidates += (Join-Path ${env:ProgramFiles(x86)} "Ollama\\ollama.exe")
  }

  foreach ($candidate in ($candidates | Where-Object { $_ } | Select-Object -Unique)) {
    if (Test-OllamaAvailable -Bin $candidate) {
      return $candidate
    }
  }

  return $null
}

$ResolvedOllamaBin = Resolve-OllamaBin -Bin $OllamaBin

if (-not $ResolvedOllamaBin) {
  Write-Host "Ollama was not found on PATH. Attempting installation via winget..."
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    throw "Ollama is not installed and winget is unavailable. Install Ollama from https://ollama.com/download/windows first."
  }

  winget install --id Ollama.Ollama -e --accept-source-agreements --accept-package-agreements
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to install Ollama via winget."
  }

  Start-Sleep -Seconds 5
  $ResolvedOllamaBin = Resolve-OllamaBin -Bin $OllamaBin
  if (-not $ResolvedOllamaBin) {
    throw "Ollama installation completed but the binary is still unavailable on PATH."
  }
}

try {
  & $ResolvedOllamaBin list | Out-Null
} catch {
  Write-Host "Ollama service does not appear ready. Attempting to start it..."
  Start-Process -FilePath $ResolvedOllamaBin -ArgumentList "serve" -WindowStyle Hidden
  Start-Sleep -Seconds 5
}

Write-Host "Pulling $ModelId ..."
& $ResolvedOllamaBin pull $ModelId
if ($LASTEXITCODE -ne 0) {
  throw "Failed to pull $ModelId from Ollama."
}

Write-Host ""
Write-Host "Ollama model pull completed."
Write-Host "Set these environment variables before starting the API:"
Write-Host "  AI_PROVIDER=OLLAMA"
Write-Host "  AI_MODEL=$ModelId"
Write-Host "  AI_BASE_URL=http://localhost:11434"
Write-Host "  AI_OLLAMA_BIN=$ResolvedOllamaBin"
Write-Host "  LETTER_FORM_AI_PROVIDER=OLLAMA"
Write-Host "  LETTER_FORM_AI_MODEL_ID=$ModelId"
Write-Host "  LETTER_FORM_AI_BASE_URL=http://localhost:11434"
Write-Host "  LETTER_FORM_AI_OLLAMA_BIN=$ResolvedOllamaBin"
