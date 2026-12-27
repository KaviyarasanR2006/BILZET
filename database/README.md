# Database Assets (`database/`)

- `docker-compose.yml` — PostgreSQL 16 (and optional Mailpit SMTP capture via `--profile mail`).
- `sql/0001_init.sql` — Exact generated PostgreSQL DDL from `backend/prisma/schema.prisma`.
- `scripts/backup.ps1` / `backup.sh` / `restore.ps1` — Production `pg_dump` / `psql` backup & recovery utilities.
- `backups/` — Target directory for timestamped `.sql` backups (gitignored).

Active Prisma schema, migrations, and seed live in `../backend/prisma/` so Prisma Client resolves natively with `@prisma/client`.
