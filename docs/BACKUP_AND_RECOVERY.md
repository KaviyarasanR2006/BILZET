# Backup & Recovery Runbook

## Automated Backups
Scripts are provided in `database/scripts/`:

- **Windows (PowerShell):**
  ```powershell
  $env:DATABASE_URL="postgresql://retailpos:PASSWORD@localhost:5432/retailpos_enterprise"
  .\database\scripts\backup.ps1
  ```
- **Linux / macOS:**
  ```bash
  export DATABASE_URL="postgresql://retailpos:PASSWORD@localhost:5432/retailpos_enterprise"
  bash database/scripts/backup.sh
  ```

Schedule nightly execution via Windows Task Scheduler or cron, and encrypt + replicate backups to off-site object storage (S3 / GCS / Azure Blob). Retain at least 30 daily and 12 monthly backups. Also back up `backend/uploads/` (logos & product images).

## Restoring a Backup
```powershell
.\database\scripts\restore.ps1 -BackupFile "database\backups\retailpos_backup_20261226_220000.sql"
```
Verify restored row counts and run `GET /api/v1/health` before reopening billing counters.
Perform a quarterly restore drill on a staging database to verify RPO/RTO targets.
