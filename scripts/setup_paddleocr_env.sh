#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV_PATH="${PROJECT_ROOT}/.venv-paddleocr"
REQUIREMENTS_PATH="${PROJECT_ROOT}/requirements-ocr.txt"
PYTHON_BIN="${PADDLEOCR_BOOTSTRAP_PYTHON_BIN:-}"

if [[ ! -f "${REQUIREMENTS_PATH}" ]]; then
  echo "OCR requirements file not found at ${REQUIREMENTS_PATH}" >&2
  exit 1
fi

if [[ -z "${PYTHON_BIN}" ]]; then
  if command -v python3 >/dev/null 2>&1; then
    PYTHON_BIN="python3"
  elif command -v python >/dev/null 2>&1; then
    PYTHON_BIN="python"
  else
    echo "Python 3.11+ is required to bootstrap PaddleOCR" >&2
    exit 1
  fi
fi

echo "Using Python: ${PYTHON_BIN}"
"${PYTHON_BIN}" -m venv "${VENV_PATH}"
"${VENV_PATH}/bin/python" -m pip install --upgrade pip
"${VENV_PATH}/bin/python" -m pip install --require-hashes --no-deps -r "${REQUIREMENTS_PATH}"
echo "PaddleOCR environment ready at ${VENV_PATH}"
