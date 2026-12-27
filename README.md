# RetailPOS Enterprise

A completely independent, production-ready **Point of Sale (POS), Billing, Inventory & Business Management Software** built from scratch with **React, TypeScript, Vite, Tailwind CSS, Node.js, Express, PostgreSQL, Prisma, Zod, Vitest & Playwright**.

---

## Folder Structure

```text
RetailPOS_Enterprise/
├── frontend/          # React 18 + TypeScript + Vite + Tailwind CSS
├── backend/           # Node.js + Express + TypeScript + Prisma (prisma/schema.prisma, migrations, seed) + Decimal.js + PDFKit
├── database/          # Docker Compose (PostgreSQL 16 + Mailpit), generated SQL DDL (sql/0001_init.sql), backup/restore scripts
├── docs/              # Deployment, Security/RBAC, Backup/Recovery & API Reference docs
├── tests/             # Playwright E2E suite & load benchmark script
├── .env.example       # Documented environment template (no hardcoded secrets)
├── .gitignore
└── README.md
```

## Key Capabilities

1. **Email OTP Authentication & RBAC** — Passwordless, phone-free Email OTP login with HMAC-hashed codes, expiration, resend cooldown, attempt caps, rate limiting, HttpOnly opaque sessions, login activity logs, and 6 seeded roles (`SUPER_ADMIN`, `STORE_ADMIN`, `MANAGER`, `CASHIER`, `INVENTORY_MANAGER`, `ACCOUNTANT`) plus custom roles.
2. **Super Admin Control Center** — Live Preview, Versioned Publish, Reset & Restore for:
   - Button/menu/heading labels in **English & Tamil (தமிழ்)**
   - Brand logo, colors, fonts, border radius & light/dark modes
   - Enable/disable individual modules, nav menu order & dashboard widgets
   - Required/optional & visible form fields
   - Tax, currency, rounding, discount limits, loyalty rules, return window & payment methods
   - Invoice template fields & labels (Thermal 80mm / 58mm / A4)
   - Safe `{{placeholder}}` Email & WhatsApp notification templates (zero arbitrary code execution)
   - Roles/permissions, branches/counters, employees & full system audit logs
3. **Product & Catalog Management** — CRUD, archive/restore, SKUs, barcodes (`bwip-js` CODE128 PNG generator), variants, HSN & GST slabs, retail/wholesale pricing, MRP, units (piece/kg/g/L/ml/pkt/box), categories/subcategories, brands, duplicate validation, and bulk **CSV/Excel (.xlsx)** import & export (with formula-injection protection).
4. **Inventory & Supply Chain** — Real-time branch-isolated stock, atomic `SELECT ... FOR UPDATE` row locking to prevent races/negative stock, purchase orders, Goods Receipts (GRN) with batch & expiry tracking, weighted average cost valuation, branch-to-branch stock transfers, damaged/expired/manual adjustments with audit reasons, low-stock & expiry alerts, and immutable movement ledger.
5. **Fast POS Billing Terminal** — Highlighted `NEW BILL` (`F1`), barcode scanner wedge + debounced search (`F2`), frequent item shortcuts, category filters, touch-friendly product cards, `+/-` and decimal qty editing, hold/resume bills (`F4`), counter opening/closing sessions with variance calculation, decimal-safe GST (`CGST`/`SGST`/`IGST`, inclusive/exclusive), split payments, idempotent checkout (`idempotencyKey`), and instant Thermal 80mm/58mm & A4 PDF receipts with Email & WhatsApp sharing.
6. **Returns, Refunds & Exchanges** — Original invoice verification, return window enforcement, partial/full qty checks, Manager Approval flow, Credit Note numbering, store credit wallet, automatic stock restoration only for `GOOD` restock-eligible items, and non-destructive financial record history.
7. **Reports & Analytics** — 100% live PostgreSQL aggregations for daily/weekly/monthly sales, product/category/cashier/branch-wise sales, GST slab breakdown, discounts, returns, purchases, expenses, estimated profit & margins, payment methods, counter sessions, and supplier outstanding dues with **CSV & PDF exports**.

---

## Quick Start (Local Development)

### Prerequisites
- **Node.js** 20+ (verified on Node v24.17.0)
- **PostgreSQL** 16+ (local service or Docker)
- **SMTP Server** (optional in dev when `DEV_OTP_CONSOLE=true`; required in production)

### 1. Start PostgreSQL (via Docker Compose)
```bash
docker compose -f database/docker-compose.yml up -d
```
*(Optional: add `--profile mail` to also launch Mailpit SMTP capture UI on `http://localhost:8025`.)*

### 2. Configure Environment Variables
Copy `.env.example` to `backend/.env` and set `DATABASE_URL`, `SESSION_SECRET`, and `OTP_SECRET`:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
For local testing without SMTP, set `DEV_OTP_CONSOLE=true` (strictly blocked in `NODE_ENV=production`).

### 3. Install Dependencies
```bash
npm --prefix backend install
npm --prefix frontend install
```

### 4. Generate Prisma Client, Apply Schema & Seed Data
```bash
npm run db:generate
npm run db:deploy      # Or: npm run db:push for rapid local setup
npm run db:seed
```

Seeded development accounts (sign in via Email OTP — zero hardcoded passwords):
| Role | Email | Branch |
|------|-------|--------|
| Super Admin | `superadmin@retailpos.local` | All Branches |
| Store Admin | `storeadmin@retailpos.local` | Chennai Main (`CHN-01`) |
| Manager | `manager@retailpos.local` | Chennai Main (`CHN-01`) |
| Cashier | `cashier@retailpos.local` | Chennai Main (`CHN-01`) |
| Inventory Manager | `inventory@retailpos.local` | Chennai Main (`CHN-01`) |
| Accountant | `accountant@retailpos.local` | Chennai Main (`CHN-01`) |
| Madurai Manager | `madurai.manager@retailpos.local` | Madurai West (`MDU-02`) |

### 5. Run Backend & Frontend
```bash
# Terminal 1
npm run dev:backend

# Terminal 2
npm run dev:frontend
```
Open `http://localhost:5173`. API health check: `http://localhost:4000/api/v1/health`.

---

## Testing & Verification Commands

```bash
npm run typecheck          # TypeScript strict check for backend + frontend
npm run test               # Vitest unit tests (backend + frontend)
npm run build              # Production compile & Vite bundle
npm run e2e                # Playwright E2E tests (desktop + mobile)
```

---

## Additional Documentation
- [Deployment Guide](docs/DEPLOYMENT.md)
- [Security & RBAC Architecture](docs/SECURITY_AND_RBAC.md)
- [Backup & Recovery Runbook](docs/BACKUP_AND_RECOVERY.md)
- [API Reference](docs/API_REFERENCE.md)
