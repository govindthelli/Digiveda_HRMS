[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$')]
    [string]$PrimaryStorageClass,

    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$')]
    [string]$BackupStorageClass,

    [string]$OutputDir = (Join-Path $PSScriptRoot 'rendered')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$templateFiles = @(
    'postgres-statefulset.yaml',
    'redis-deployment.yaml'
)

New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null

foreach ($templateFile in $templateFiles) {
    $templatePath = Join-Path $PSScriptRoot $templateFile

    if (-not (Test-Path $templatePath)) {
        throw "Template file not found: $templatePath"
    }

    $content = Get-Content -Path $templatePath -Raw
    $rendered = $content.
        Replace('__PRIMARY_STORAGE_CLASS__', $PrimaryStorageClass).
        Replace('__BACKUP_STORAGE_CLASS__', $BackupStorageClass)

    $remainingPlaceholders = @(
        [regex]::Matches($rendered, '__[A-Z0-9_]+__') |
            ForEach-Object { $_.Value } |
            Select-Object -Unique
    )

    if ($remainingPlaceholders.Count -gt 0) {
        throw "Unresolved placeholders remain in ${templateFile}: $($remainingPlaceholders -join ', ')"
    }

    $outputPath = Join-Path $OutputDir $templateFile
    Set-Content -Path $outputPath -Value $rendered -NoNewline
    Write-Host "Rendered $outputPath"
}

Write-Host "Rendered manifests are ready in $OutputDir"
