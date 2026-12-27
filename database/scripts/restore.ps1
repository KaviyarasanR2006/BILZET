param(
  [Parameter(Mandatory = $true)][string]$BackupFile,
  [string]$DatabaseUrl = $env:DATABASE_URL
)

if (-not $DatabaseUrl) {
  Write-Error "DATABASE_URL is required."
  exit 1
}
if (-not (Test-Path $BackupFile)) {
  Write-Error "Backup file not found: $BackupFile"
  exit 1
}

psql "$DatabaseUrl" --single-transaction --set ON_ERROR_STOP=1 --file="$BackupFile"
if ($LASTEXITCODE -ne 0) {
  Write-Error "Restore failed with exit code $LASTEXITCODE"
  exit $LASTEXITCODE
}
Write-Host "Database restored successfully from $BackupFile"
