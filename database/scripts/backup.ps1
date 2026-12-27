param(
  [string]$DatabaseUrl = $env:DATABASE_URL,
  [string]$OutputDir = "$PSScriptRoot\..\backups"
)

if (-not $DatabaseUrl) {
  Write-Error "DATABASE_URL is required. Pass -DatabaseUrl or set `$env:DATABASE_URL."
  exit 1
}

New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$outFile = Join-Path $OutputDir "retailpos_backup_$timestamp.sql"

pg_dump --dbname="$DatabaseUrl" --no-owner --no-privileges --clean --if-exists --file="$outFile"
if ($LASTEXITCODE -ne 0) {
  Write-Error "pg_dump failed with exit code $LASTEXITCODE"
  exit $LASTEXITCODE
}
Write-Host "Backup saved to $outFile"
