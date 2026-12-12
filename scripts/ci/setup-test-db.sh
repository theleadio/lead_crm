#!/usr/bin/env bash
# Builds an empty test database for the *-db tests: Supabase's browser roles,
# every CRM migration (lib/db/migrations) and every sales migration
# (db/migrations) in name order. No data: the CI seeds after the sales tests,
# which expect no other confirmed seats (tests/sales/lms-handoff-db.test.ts),
# while the CRM tests expect the fake seed users (scripts/seed-dev.ts). Never point it at a
# real database: it refuses anything but localhost.
#
#   DATABASE_URL=postgres://postgres@localhost:5432/crm_test?sslmode=disable \
#     bash scripts/ci/setup-test-db.sh
set -euo pipefail
case "$DATABASE_URL" in
  *@localhost*|*@127.0.0.1*) ;;
  *) echo "setup-test-db: DATABASE_URL must be a local database" >&2; exit 1 ;;
esac
psql_url="${DATABASE_URL%%\?*}"
run() { psql "$psql_url" -v ON_ERROR_STOP=1 -q "$@"; }

# Supabase has these roles; several migrations revoke from them when present.
run -c "DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END \$\$;"

for f in $(ls lib/db/migrations/*.sql | sort); do
  # 030 is a one-off data fix that refuses to run on an empty database.
  case "$f" in *030_lms_seat_price_blank.sql) continue ;; esac
  run -f "$f"
done
for f in $(ls db/migrations/*.sql | sort); do run -f "$f"; done

