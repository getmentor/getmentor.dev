# Environment Variables

The example files are the reference for individual variables. This page explains which file is used
where and what it takes to change a value.

## Files

| File | Used by | Purpose |
|------|---------|---------|
| `infra/.env` | `dev.sh`, `deploy-dev.sh` | Local development |
| `infra/.env.production` | `deploy.sh`, `rollback.sh` | Everything for production: deploy credentials, frontend build values and runtime secrets |
| `/opt/getmentor-infra/.env` on the VM | `docker-compose` in production | Copy of `.env.production` plus image tags, written by `deploy.sh` |
| `/opt/getmentor-infra/.env.backup` on the VM | Automatic rollback | The previous `.env` |
| `infra/backup/.env.backup` | `backup/backup-db.sh` | Database connection for manual backups. Unrelated to the file above |

Create the first two from their templates, [.env.example](.env.example) and
[.env.production.example](.env.production.example):

```bash
cp .env.example .env
cp .env.production.example .env.production
```

`.env.production` can be a regular file or a named pipe served by a 1Password Environment. The
scripts read it once per run.

The templates don't list everything. Each app documents its own variables in
[web/.env.example](../web/.env.example) and [api/.env.example](../api/.env.example), and some shared
ones, such as `BACKUP_*`, are only in [.env.example](.env.example). For production, check all of them
and add what you need to `.env.production`: the containers get their settings only from that file.

## Keeping secrets out of git

This repository is public. `.env`, `.env.production` and `backup/.env.backup` are gitignored, and
only the `*.example` files are committed, with placeholder values.

- Keep a copy of `.env.production` in a password manager or secrets vault.
- Use different values for development, staging and production.
- Generate tokens with `openssl rand -base64 32`.
- If a secret is ever committed, rotate it. Removing the commit isn't enough.

## Build-time and runtime variables

| | Build-time | Runtime |
|--|-----------|---------|
| Which | Frontend `NEXT_PUBLIC_*`, and the `FARO_*` and `POSTHOG_*` values used to upload source maps | Everything else |
| When it's read | While the frontend image is built | When a container is created |
| To change it in production | Edit `.env.production`, then deploy the frontend | Edit `.env.production`, then deploy anything |

`NEXT_PUBLIC_*` values end up in the JavaScript sent to browsers, so never put a secret in one. The
full list of build arguments is in [web/Dockerfile](../web/Dockerfile).

Any deploy uploads the whole `.env.production`, including with `--backend-only`. Edits made directly
on the VM work until the next deploy overwrites them.

## Deploy variables

Read by `deploy.sh` and `rollback.sh` on your machine:

| Variable | Description |
|----------|-------------|
| `YANDEX_REGISTRY_ID` | Container Registry ID |
| `YANDEX_SA_KEY_FILE` | Local path to the service account JSON key that can push and pull images |
| `VM_SSH_HOST`, `VM_SSH_USER`, `VM_SSH_KEY_FILE` | Production VM. The key file is a local path |
| `VM_SSH_HOST_STAGING`, `VM_SSH_USER_STAGING`, `VM_SSH_KEY_FILE_STAGING` | Staging VM, for `deploy.sh --staging` |
| `DOMAIN` | Site domain. Also used by Traefik for routing |

`FRONTEND_IMAGE_TAG` and `BACKEND_IMAGE_TAG` are managed by the scripts. Don't set them in
`.env.production`. `IMAGE_TAG` is a legacy fallback that Compose uses only when they're missing.

## Backend variables

The API doesn't start without these:

- `DATABASE_URL`. In development the Compose file sets it to the local database.
- `INTERNAL_MENTORS_API`. The frontend sends the same value as `GO_API_INTERNAL_TOKEN`, so the two
  must match.
- `MENTORS_API_LIST_AUTH_TOKEN`
- `RECAPTCHA_V2_SECRET_KEY`
- The token of the selected analytics provider: `POSTHOG_API_KEY` for `ANALYTICS_PROVIDER=posthog`,
  `MIXPANEL_TOKEN` for `mixpanel`, both for `dual`.
- `O11Y_PROFILING_ENDPOINT`, when `O11Y_PROFILING_ENABLED=true`

It starts without these, but the features they serve don't work:

| Variable | Without it |
|----------|------------|
| `JWT_SECRET` | Mentor, moderator and mentee login is disabled |
| `YANDEX_STORAGE_*` | Profile pictures can't be uploaded |
| `*_TRIGGER_URL` | The matching notification, such as a login email, isn't sent |

The complete list, with defaults, is in [api/config/config.go](../api/config/config.go).

## Infrastructure variables

| Variables | Used for |
|-----------|----------|
| `LETSENCRYPT_EMAIL`, `CLOUDFLARE_DNS_API_TOKEN` | TLS certificates |
| `GCLOUD_*` | Sending telemetry to Grafana Cloud |
| `METRICS_AUTH_TOKEN` | Protects the frontend's `/api/metrics`. Alloy sends the same token |
| `YANDEX_FOLDER_ID`, `YANDEX_MONITORING_API_KEY`, `YANDEX_MANAGED_PROMETHEUS_WORKSPACE_ID` | Copying Yandex Cloud metrics to Managed Prometheus |
| `POSTGRES_OBS_DSN` | Database observability. `deploy.sh` writes it to `alloy-secrets/` on the VM |
| `BACKUP_*` | [Database backups](README.md#database-backups) |

## MCP server

The public MCP server at `/api/mcp` runs in the frontend container. Both variables are optional:
`MCP_RATE_LIMIT_PER_MINUTE` limits requests per client IP (`0` disables the limit), and
`OPENAI_APPS_CHALLENGE_TOKEN` is served at `/.well-known/openai-apps-challenge`.

An older version ran in the backend. If you still have the `mcp` DNS record, `MCP_AUTH_TOKEN` or
`MCP_ALLOW_ALL`, you can delete them.

## Checking what a container received

These print secret values, so don't paste the output anywhere:

```bash
docker exec getmentor-backend printenv DATABASE_URL
docker exec getmentor-frontend printenv GO_API_INTERNAL_TOKEN
```

After editing `.env` on the VM, recreate the containers with `docker-compose up -d`.
`docker-compose restart` keeps the old values.
