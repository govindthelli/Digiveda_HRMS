param(
  [string]$PythonBin = "python",
  [string]$ModelId = "meta-llama/Llama-3.1-8B-Instruct",
  [string]$ModelPath = (Join-Path (Resolve-Path (Join-Path $PSScriptRoot "..")) "models\\meta-llama--Llama-3.1-8B-Instruct")
)

$ErrorActionPreference = "Stop"

Write-Host "Installing local inference dependencies..."
& $PythonBin -m pip install --upgrade pip
if ($LASTEXITCODE -ne 0) { throw "Failed to upgrade pip." }
& $PythonBin -m pip install --upgrade huggingface_hub transformers accelerate sentencepiece safetensors --extra-index-url https://download.pytorch.org/whl/cpu
if ($LASTEXITCODE -ne 0) { throw "Failed to install Hugging Face inference dependencies." }
& $PythonBin -m pip install --upgrade torch --index-url https://download.pytorch.org/whl/cpu
if ($LASTEXITCODE -ne 0) { throw "Failed to install torch." }

if (-not $env:HF_TOKEN) {
  throw "HF_TOKEN is required to download $ModelId. The Meta Llama repository is gated."
}

New-Item -ItemType Directory -Path $ModelPath -Force | Out-Null

$downloadScript = @'
import os
import sys
from huggingface_hub import snapshot_download

model_id = sys.argv[1]
target_path = sys.argv[2]
token = os.environ.get("HF_TOKEN")
if not token:
    raise SystemExit("HF_TOKEN is required for gated model download")

snapshot_download(
    repo_id=model_id,
    local_dir=target_path,
    local_dir_use_symlinks=False,
    token=token,
)
print(target_path)
'@

Write-Host "Downloading model to $ModelPath ..."
$downloadScript | & $PythonBin - $ModelId $ModelPath
if ($LASTEXITCODE -ne 0) {
  throw "Model download failed for $ModelId. Verify HF_TOKEN access to the gated repository."
}

Write-Host ""
Write-Host "Local model download completed."
Write-Host "Set these environment variables before starting the API:"
Write-Host "  AI_PROVIDER=HUGGINGFACE_LOCAL"
Write-Host "  AI_MODEL=$ModelId"
Write-Host "  AI_MODEL_PATH=$ModelPath"
Write-Host "  AI_PYTHON_BIN=$PythonBin"
Write-Host "  LETTER_FORM_AI_MODEL_ID=$ModelId"
Write-Host "  LETTER_FORM_AI_MODEL_PATH=$ModelPath"
Write-Host "  LETTER_FORM_AI_PYTHON_BIN=$PythonBin"
