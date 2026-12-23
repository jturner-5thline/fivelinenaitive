#!/usr/bin/env bash
# Rules test on a throwaway local Postgres (never the live database). Run as a non-root user:
#   nix shell nixpkgs#postgresql_15 -c bash supabase/tests/lender_responsiveness/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
export LANG=C LC_ALL=C
initdb -D "$tmp/pg" -U postgres >/dev/null
pg_ctl -D "$tmp/pg" -o "-k $tmp -c listen_addresses=''" -l "$tmp/pg.log" start >/dev/null
trap 'pg_ctl -D "$tmp/pg" stop >/dev/null; rm -rf "$tmp"' EXIT
P=(psql -h "$tmp" -U postgres -v ON_ERROR_STOP=1 -q)
"${P[@]}" -f "$here/fixtures.sql" >/dev/null
# The launch time separates back-filled from live email; move it back so test "new" mail is live.
sed 's/2026-12-23T21:00:00Z/2026-01-01T00:00:00Z/' "$here"/../../../drizzle/migrations/*_lender_responsiveness_history.sql > "$tmp/migration.sql"
"${P[@]}" -1 -f "$tmp/migration.sql" >/dev/null
"${P[@]}" -f "$here/assert.sql"
