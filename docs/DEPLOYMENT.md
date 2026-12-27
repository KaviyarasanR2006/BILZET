# Deployment Guide — RetailPOS Enterprise

## Required Production Environment Variables

| Variable | Description | Required |
|----------|-------------|----------|
| `NODE_ENV` | Set to `production` | Yes |
| `DATABASE_URL` | PostgreSQL 16+ connection URI (TLS recommended: `?sslmode=require`) | Yes |
| `SESSION_SECRET` | CSPRNG hex string, minimum 32 chars (64 recommended) | Yes |
| `OTP_SECRET` | Separate CSPRNG hex string, minimum 32 chars | Yes |
| `APP_ORIGIN` | Comma-separated exact HTTPS origin(s) for CORS | Yes |
| `COOKIE_SECURE` | Set to `true` behind HTTPS | Yes |
| `TRUST_PROXY` | Set to `true` behind Nginx / ALB / Cloudflare | Yes |
| `DEV_OTP_CONSOLE` | **Must be `false`** (startup exits if true in prod) | Yes |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Transactional SMTP credentials (SES, Resend SMTP, Postmark, Google Workspace, etc.) | Yes |
| `SEED_SUPER_ADMIN_EMAIL` | Initial Super Admin work email for bootstrap | Bootstrap |
| `SEED_DEMO_DATA` | Set to `false` for production seeding | Yes |

## Production Build & Startup Sequence

```bash
# 1. Install dependencies
npm --prefix backend ci --include=dev
npm --prefix frontend ci --include=dev

# 2. Generate Prisma Client & build
npm --prefix backend run db:generate
npm --prefix backend run build
npm --prefix frontend run build

# 3. Apply database migrations & bootstrap metadata (roles, perms, EN/TA translations, Super Admin)
NODE_ENV=production npm --prefix backend run db:deploy
SEED_DEMO_DATA=false SEED_SUPER_ADMIN_EMAIL=owner@yourstore.com npm --prefix backend run db:seed

# 4. Run API server
NODE_ENV=production npm --prefix backend run start
```

## Reverse Proxy (Nginx Example)
- Serve `frontend/dist/` statically with `try_files $uri /index.html;`.
- Proxy `/api/` and `/uploads/` to `http://127.0.0.1:4000` forwarding `X-Forwarded-For` and `X-Forwarded-Proto`.
- Enforce HTTPS + HSTS (`COOKIE_SECURE=true`).

## Post-Deployment Checklist
1. Verify `GET /api/v1/health` returns `{ "status": "ok", "database": "connected" }`.
2. Sign in with `SEED_SUPER_ADMIN_EMAIL` via real Email OTP delivery.
3. Upload store logo, configure GSTIN, branches, counters, invoice prefix & return policy in **Control Center**.
4. Configure automated nightly backups (`database/scripts/backup.sh` or `backup.ps1`).
5. Create real employee accounts and assign least-privilege roles.
