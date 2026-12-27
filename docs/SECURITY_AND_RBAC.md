# Security, RBAC & Multi-Branch Isolation

## Authentication (Email OTP)
- No phone number or static password storage required.
- 6-digit OTPs generated with `crypto.randomInt(100000, 1000000)`.
- Stored exclusively as HMAC-SHA256 digests (`OTP_SECRET`), verified using `crypto.timingSafeEqual`.
- Configurable TTL (default 5 min), resend cooldown (default 60s), max verification attempts (default 5), and endpoint rate limiting.
- Opaque 256-bit CSPRNG session tokens stored server-side as HMAC-SHA256 hashes inside `Session`, sent via `HttpOnly` cookie with configurable `Secure` and `SameSite`.
- Deactivating a user immediately revokes all active sessions.
- Every OTP request, failure, expiry, cooldown hit, login, logout, and access denial is logged to `LoginActivity`.

## Authorization & Branch Isolation
- Permissions are enforced strictly on **every Express backend endpoint** via `requireAuth` and `requirePermission(...)`. Frontend visibility checks are purely UX conveniences.
- Non-Super-Admin users without `admin.all_branches` are locked server-side to their assigned `branchId` across POS checkout, inventory, invoices, returns, transfers, and reports.
- Super Admin permissions cannot accidentally strip `admin.roles`, `admin.config`, or `admin.all_branches` from `SUPER_ADMIN`.

## Financial & Concurrency Integrity
- Monetary math uses `decimal.js` (`ROUND_HALF_UP`) + PostgreSQL `DECIMAL(14,2)` / `DECIMAL(14,3)` columns.
- POS checkout uses `idempotencyKey @unique` to reject duplicate billing retries.
- Stock deductions lock `BranchInventory` rows with `SELECT ... FOR UPDATE` in deterministic sorted order inside a single transaction to prevent race conditions, deadlocks, and negative stock.
- Sequential document numbers (`INV`, `PO`, `GRN`, `TRF`, `RET`, `CN`) use atomic `INSERT ... ON CONFLICT DO UPDATE RETURNING`.
- Financial records (`Invoice`, `Payment`, `ReturnRecord`, `StockMovement`, `AuditLog`) are never hard-deleted.

## Input, File & Customization Safety
- All API payloads validated with strict Zod schemas.
- Parameterized Prisma queries (raw SQL uses tagged template parameters only).
- Product/logo uploads enforce extension + MIME allowlists and size limits; served with `X-Content-Type-Options: nosniff`.
- CSV exports neutralize Excel formula injection (`=`, `+`, `-`, `@`).
- Super Admin Control Center allows structured JSON customization only — **no arbitrary JS, SQL, HTML, or `eval` execution**. Notification templates support whitelisted `{{placeholder}}` substitution only.
- HTTP security headers applied via `helmet`.
