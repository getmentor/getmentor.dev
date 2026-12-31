# Database migrations

Migrations run as a separate step before the API starts, never inside it. The binary (`cmd/migrate/main.go`, logic in `pkg/db/migrate.go`) uses [golang-migrate](https://github.com/golang-migrate/migrate). It applies every pending `*.up.sql` file in `migrations/` in order and records the current version in the `schema_migrations` table. When there is nothing to apply it succeeds.

## Run locally

```bash
make migrate                    # build bin/migrate, load .env, apply
./scripts/migrate.sh --build    # the same without make
```

The binary loads the full API configuration, so it needs the same required variables as the API, not only `DATABASE_URL`. `DATABASE_TLS_SERVER_NAME` is needed only when the certificate name differs from the database host.

The local Docker stack (`infra/dev.sh`) runs migrations by itself.

## Production

The API image contains `/app/migrate` and the SQL files. In `infra/docker-compose.yml` the `migrate` service runs once, and `backend` starts only after it succeeds. On the VM, in the directory with the compose file:

```bash
docker-compose run --rm migrate    # run by hand
docker-compose logs migrate        # why it failed
```

See [../infra/DEPLOYMENT.md](../infra/DEPLOYMENT.md) for the whole flow. Rolling back an image does not roll back the schema.

## Add a migration

Files are named `NNNNNN_description.up.sql` and `NNNNNN_description.down.sql`, with the next free number. Create them by hand or with the golang-migrate CLI:

```bash
migrate create -ext sql -dir migrations -seq description_here
```

- Never change a migration that has been applied anywhere.
- Keep migrations small and compatible with the API version that is still running.
- Write a down file when the change can be reversed (`000002_populate_tags` has none).
- Test on a local database first.

## Undo or repair

The `migrate` binary only goes up. In an emergency use the golang-migrate CLI:

```bash
migrate -path migrations -database "$DATABASE_URL" version
migrate -path migrations -database "$DATABASE_URL" down 1     # may lose data
migrate -path migrations -database "$DATABASE_URL" force <N>  # clear the dirty flag after fixing a failed migration by hand
```

To reset a **development** database (drops all data):

```bash
psql "$DATABASE_URL" -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
make migrate
```

## Schema notes

- Timestamps are `timestamptz`.
- A partial unique index allows one email per active, non-deleted mentor that has a Telegram chat id.
- Mentors are soft-deleted (`deleted_at`). If a mentor row is removed, its client requests stay (`ON DELETE SET NULL`).
- `airtable_id` columns are left over from the original import from Airtable.
