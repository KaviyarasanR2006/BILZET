# API Reference (`/api/v1`)

All endpoints return `{ success: true, data: ... }` or `{ success: false, error: { code, message, details? } }`.
Protected endpoints require the `rpos_session` HttpOnly cookie (or `Authorization: Bearer <token>`).

## Health
- `GET /health` — Server + PostgreSQL connectivity probe.

## Auth (`/auth`)
- `GET /bootstrap` — Public branding & EN/TA translations for login screen.
- `POST /request-otp` — Send 6-digit Email OTP (`{ email }`).
- `POST /verify-otp` — Verify OTP & issue HttpOnly session (`{ email, otp }`).
- `GET /me` — Current user, permissions, branches, active `AppConfig`, translations.
- `POST /logout` — Revoke session & clear cookie.
- `PATCH /active-branch` — Switch active branch (requires `admin.all_branches`).
- `PATCH /locale` — Persist preferred locale (`en` | `ta`).
- `GET /login-activity` — Audit log of authentication events (`users.view`).

## Super Admin Control Center (`/admin`)
- `GET /config`, `POST /config`, `POST /config/reset`, `GET /config/history`, `POST /config/restore/:versionId`
- `POST /logo` — Upload branding logo (PNG/JPG/WebP).
- `GET /translations`, `PUT /translations` — Bulk EN/TA translation editor.
- `GET /roles`, `POST /roles`, `PUT /roles/:id/permissions`
- `GET /branches`, `POST /branches`, `PUT /branches/:id`, `POST /branches/:branchId/counters`
- `GET /users`, `POST /users`, `PUT /users/:id`
- `GET /audit-logs`

## Products & Catalog (`/products`)
- `GET /meta`, `POST /categories`, `POST /brands`
- `GET /barcode/:code` — Real CODE128 PNG barcode.
- `GET /lookup?q=&branchId=` — Fast exact barcode/SKU lookup for POS scanners.
- `GET /export?format=csv|xlsx`, `POST /import` — Bulk CSV/Excel import & export.
- `GET /` — Paginated, sorted, filtered list with branch stock.
- `POST /`, `PUT /:id`, `POST /:id/archive`, `POST /:id/restore`, `POST /:id/variants`, `POST /upload-image`

## Inventory (`/inventory`)
- `GET /stock?branchId=&filter=all|low|out&q=` — Stock levels + cost/retail valuation.
- `GET /expiring-batches?branchId=&days=30`
- `POST /adjust` — Atomic adjustment (`ADJUSTMENT_ADD`, `ADJUSTMENT_SUB`, `DAMAGED`, `EXPIRED`).
- `GET /movements` — Immutable stock ledger.
- `GET /transfers`, `POST /transfers`, `POST /transfers/:id/dispatch`, `POST /transfers/:id/receive`

## POS Billing & Invoices (`/pos`)
- `GET /counters`, `POST /counters/open`, `POST /counters/:sessionId/close`
- `GET /held-bills`, `POST /held-bills`, `DELETE /held-bills/:id`
- `POST /checkout` — Atomic, idempotent checkout (`idempotencyKey`), decimal-safe GST, split payments.
- `GET /invoices`, `GET /invoices/:id`, `GET /invoices/:id/pdf?format=THERMAL_80|THERMAL_58|A4`
- `POST /invoices/:id/reprint`, `POST /invoices/:id/share-email`, `GET /invoices/:id/whatsapp-link`

## Parties & Purchasing (`/parties`)
- `GET/POST /customer-groups`, `GET/POST/PUT /customers`, `GET /customers/:id/history`
- `GET/POST/PUT /suppliers`, `POST /suppliers/:id/payments`
- `GET/POST /purchase-orders`, `GET/POST /goods-receipts`, `GET/POST /expenses`

## Returns (`/returns`)
- `GET /`, `POST /`, `POST /:id/approve`, `POST /:id/reject`

## Reports (`/reports`)
- `GET /dashboard` — Live KPIs, 7-day trend, payment split, top products, recent invoices.
- `GET /summary?from=&to=&branchId=` — Full report suite.
- `GET /export?format=csv|pdf&from=&to=` — Report file export.
