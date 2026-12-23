# Running the API integration suite

The suite (`pnpm --filter @araf/api test`) is **not** a unit test. It starts a real database and Redis, applies every migration, seeds data, and exercises the HTTP API.

## Requirements

| Requirement | Why | Check |
|---|---|---|
| Redis 6+ reachable at `REDIS_URL` (for example `redis://127.0.0.1:6379`) | The rate limiter (`core.services.ts`) connects at startup. `REDIS_URL` is required by the config schema. | `redis-cli -u $REDIS_URL ping` returns `PONG` |
| `redis-cli` on `PATH` | Global setup clears `rl:*` keys with `redis-cli --scan … \| xargs redis-cli del`. | `redis-cli --version` |
| A POSIX shell (`/bin/bash`) | That pipeline runs under bash. On Windows use WSL or Git Bash, or run in Linux CI. | `bash -c "echo ok"` |
| PostgreSQL with a role that has `CREATEDB` (minimum version not verified; the Prisma migrations have been applied on PostgreSQL 16, but the API suite itself has not been run) | Global setup runs `psql … -c "CREATE DATABASE araf_test_<timestamp>"` for each run. | `psql "$DATABASE_URL" -c "select 1"` |
| `psql` on `PATH` | Used by global setup to create the database. | `psql --version` |
| Root `.env` (git-ignored) | `setup-env.ts` loads `../../../.env` at the repo root. | `test -f .env` |
| `packages/database` built, Prisma client generated | Global setup runs `prisma migrate deploy` and `node dist/seed.js`. | `pnpm --filter @araf/database build` |

## Setup

1. Copy the template and generate local secrets:

   ```sh
   cp .env.example .env
   node scripts/generate-env.mjs > .env   # or edit .env, keeping the generated secrets
   ```

   Set `DATABASE_URL` and `REDIS_URL` to the local services. Never copy production values into `.env`.

2. Build the database package:

   ```sh
   pnpm install --frozen-lockfile
   pnpm --filter @araf/database build
   ```

3. Start Redis and Postgres, then run:

   ```sh
   pnpm --filter @araf/api test
   ```

## Isolation

- Each run creates a new `araf_test_<timestamp>` database. Existing databases are never dropped by the suite.
- To reuse one migrated database, set `TEST_DATABASE_URL` and `TEST_DATABASE_URL_FIXED=1` (the setup then skips database creation).
- `RATE_LIMIT_MULTIPLIER=50` is set by `setup-env.ts` so many journeys can run from one IP. It must never be set in production (the config rejects it there).
- Notifications stay on the sandbox inbox. `RESEND_API_KEY` and `EMAIL_FROM` are removed in tests.

## Cleanup

Old `araf_test_*` databases accumulate. Drop them deliberately on a dedicated local cluster only, for example:

```sh
psql "$DATABASE_URL" -tAc "select datname from pg_database where datname like 'araf_test_%'"
```

## Not covered here

Redis and the CI runner must be available before this suite can report a result. Until it has been run successfully, the suite's status is **not verified**.
