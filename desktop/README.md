# BILZET POS — Offline-First Windows Desktop App

Installable Windows desktop wrapper for **BILZET POS** using **Electron 36+** and embedded **SQLite** (`node:sqlite` `DatabaseSync` — no native C++ build tools required).

## Features Included
- Local embedded SQLite store (`bilzet-local.sqlite`) inside `%APPDATA%\bilzet-pos-desktop\bilzet-pos-data\`
- Offline tables with `offline_id`, `server_id`, `sync_status`, and `updated_at`: `products`, `inventory_movements`, `customers`, `invoices`, `invoice_items`, `sync_queue`, `settings`
- Security-first: **zero** passwords, OTPs, cookies, or API secrets are stored inside SQLite (sync reuses Electron's session cookies only when online)
- Idempotent cloud synchronization via `GET /api/v1/sync/pull` and `POST /api/v1/sync/push` (subject to subscription `offlineAllowed` policy)
- Local SQLite database **Backup** and **Restore** via native Windows file dialogs
- Native receipt printing (`webContents.print`)

## Local Development & Testing
1. First build the web frontend so bundled offline assets exist:
   ```powershell
   cd ..\frontend
   npm.cmd run build
   ```
2. Install Electron dependencies and launch:
   ```powershell
   cd ..\desktop
   npm.cmd install
   npm.cmd run start
   ```
   To force loading the bundled offline build without a running Vite dev server:
   ```powershell
   npm.cmd run start:local
   ```

## Build Windows Installer (`.exe` NSIS)
```powershell
cd desktop
npm.cmd install
npm.cmd run build:win
```
Output installer will be created in `desktop\dist-installer\`.

## First-Time Login & Online/Offline Policy
- First-time registration and authentication (Email OTP or Continue with Google) require an internet connection.
- Email delivery, WhatsApp Cloud API invoice sharing, and cloud synchronization require internet connectivity and are enforced server-side.
