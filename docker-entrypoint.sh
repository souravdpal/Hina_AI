#!/bin/sh
set -eu

mkdir -p /app/data
migrations_hash="$( { sha256sum prisma/schema.prisma prisma/migrations/migration_lock.toml; find prisma/migrations -type f -name migration.sql -print0 | sort -z | xargs -0 -r sha256sum; } | sha256sum | awk '{print $1}')"
marker=/app/data/.prisma-migrations.sha
if [ ! -f /app/data/app.db ] || [ ! -f "$marker" ] || [ "$(cat "$marker")" != "$migrations_hash" ]; then
  ./node_modules/.bin/prisma migrate deploy --schema prisma/schema.prisma
  printf '%s\n' "$migrations_hash" > "$marker"
fi
exec npm run start -- --hostname 0.0.0.0
