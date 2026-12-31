# GetMentor Infrastructure

Docker Compose setup for running GetMentor locally and in production on a Yandex Cloud VM,
plus the deploy scripts, observability config and database backups.

> **This repository is public.** Secrets never go in git: not in code, docs, examples, issues or
> commit messages. Real values live only in the gitignored `.env`, `.env.production` and
> `backup/.env.backup` files, and in GitHub Actions secrets.

## Documentation

| Document | What it covers |
|----------|----------------|
| [DEPLOYMENT.md](DEPLOYMENT.md) | Deploying, rolling back, GitHub Actions, switching from the separate repos |
| [ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md) | Which env file does what, build-time vs runtime variables |
| [docs/yandex-cloud-setup.md](docs/yandex-cloud-setup.md) | Creating the registry, service accounts, VM and DNS from scratch |
| [docs/troubleshooting.md](docs/troubleshooting.md) | Diagnosing production problems |
| [grafana/README.md](grafana/README.md) | Grafana dashboards and alerts as code |
| [posthog/dashboards/README.md](posthog/dashboards/README.md) | PostHog dashboards as code |
| [migration/README.md](migration/README.md) | One-off data migration scripts (Azure, Airtable) |

## Architecture

```
Internet ──► Traefik :80/:443 ──► frontend :3000 ──► backend :8081 ──► PostgreSQL (managed)
             TLS termination      Next.js (web/)     Go API (api/)      Object Storage

frontend, backend, backup, cAdvisor ──► Grafana Alloy ──► Grafana Cloud
```

| Service | Purpose | Public |
|---------|---------|--------|
| `traefik` | Reverse proxy. Redirects HTTP to HTTPS, gets Let's Encrypt certificates through a Cloudflare DNS challenge | Yes, ports 80 and 443 |
| `frontend` | Next.js app, image `getmentor-frontend`, built from [`../web`](../web) | Through Traefik |
| `migrate` | Runs database migrations from the backend image and exits. `backend` waits for it | No |
| `backend` | Go API, image `getmentor-backend`, built from [`../api`](../api) | No |
| `backup` | Scheduled `pg_dump` to S3-compatible storage, built on the VM from [`backup/`](backup) | No |
| `alloy` | Ships metrics, logs, traces and profiles to Grafana Cloud | No |
| `cadvisor` | Container CPU, memory and network metrics for Alloy | No |

In development, `traefik`, `alloy`, `cadvisor` and `backup` are disabled so that local runs can't
send data to production, and a local `postgres` container is added.

## Layout

```
infra/
├── docker-compose.yml       # Production stack
├── docker-compose.dev.yml   # Development overrides
├── dev.sh, deploy-dev.sh    # Local development
├── deploy.sh, rollback.sh   # Production deploy and rollback
├── scripts/                 # Shell helpers shared by the scripts above
├── remote/                  # Scripts that deploy and rollback run on the VM
├── alloy/                   # Grafana Alloy config
├── backup/                  # Database backup container and manual backup script
├── grafana/, posthog/       # Dashboards as code
├── migration/               # One-off data migration scripts
└── docs/                    # Cloud setup and troubleshooting
```

The production VM keeps these files in `/opt/getmentor-infra`. It isn't a git checkout:
`deploy.sh` uploads what the VM needs.

## Local development

You need Docker with Compose v2, available as the `docker-compose` command.

```bash
git clone https://github.com/getmentor/getmentor.dev.git
cd getmentor.dev/infra
cp .env.example .env    # then fill in the values, see ENVIRONMENT_VARIABLES.md
./dev.sh up-d
```

| Service | URL |
|---------|-----|
| Frontend | http://localhost:3200 |
| Backend health | http://localhost:8181/api/healthcheck |
| PostgreSQL | `localhost:5434`; `./dev.sh db` prints the connection string |

The ports are offset so that this stack can run next to the openmentor.io one. Override them with
`FRONTEND_DEV_PORT`, `BACKEND_DEV_PORT` and `POSTGRES_DEV_PORT` in `.env`.

The frontend mounts `../web` and hot-reloads. The backend is a compiled image, so rebuild it after
changing Go code by running `./dev.sh up-d` again.

| Command | What it does |
|---------|--------------|
| `./dev.sh up` / `up-d` | Build and start, attached / in the background |
| `./dev.sh down` | Stop the app services. PostgreSQL keeps running |
| `./dev.sh restart` | Restart containers without rebuilding |
| `./dev.sh logs [service]` | Follow logs |
| `./dev.sh ps`, `health` | Show status, check health |
| `./dev.sh rebuild` | Rebuild without cache |
| `./dev.sh db` | Show how to connect to the database |
| `./dev.sh clean` | Same as `down`, but also deletes log volumes and prunes unused Docker data **across your whole machine** |

`./deploy-dev.sh` does the same as `up-d`, and also waits for each service to become healthy.

To stop everything, including PostgreSQL, run this. Add `-v` to delete the local database too:

```bash
docker-compose -f docker-compose.yml -f docker-compose.dev.yml down
```

## Observability

Alloy scrapes metrics from the containers, tails their log files and receives traces and profiles
from the apps. It sends everything to Grafana Cloud, and forwards Yandex Cloud Monitoring metrics to
Yandex Managed Prometheus. The configuration is in [alloy/config.alloy](alloy/config.alloy).

Useful label values: `service_name` is `getmentor-frontend`, `getmentor-api` or
`getmentor-db-backup`.

## Database backups

The `backup` container runs `pg_dump` every `BACKUP_INTERVAL` and uploads the dump with a `.sha256`
checksum to `s3://$BACKUP_S3_BUCKET/$BACKUP_S3_PREFIX/YYYY/MM/`. It's configured with the `BACKUP_*`
variables. [.env.example](.env.example) describes them, along with the bucket setup.

- **Retention and protection** come from the bucket, not the container: a lifecycle rule expires old
  backups. The storage key only needs `s3:PutObject`, granted by a bucket policy. Don't use the
  `storage.uploader` role, which also grants read and overwrite. With versioning and Object Lock, a
  compromised VM can't read, delete or overwrite existing backups.
- **Encryption**: set `BACKUP_AGE_RECIPIENTS` to one or more `age` public keys and keep the private
  key off the VM. Without it, dumps are uploaded unencrypted.
- **Monitoring**: logs go to Loki as `service_name="getmentor-db-backup"`; alert on `level="error"`.
  Docker reports the container as unhealthy when the last successful backup is older than two
  intervals.
- **Size limit**: each file is uploaded in a single request, so a dump can't exceed 5 GB.

Check the status on the VM:

```bash
docker logs --tail 20 getmentor-backup
```

Take a one-off backup to your own machine, from `infra/`:

```bash
cp backup/.env.backup.example backup/.env.backup    # then fill it in
./backup/backup-db.sh
```

Restore from storage, using a key that can read the bucket:

```bash
aws --endpoint-url https://storage.yandexcloud.net s3 cp s3://<bucket>/<prefix>/<YYYY>/<MM>/<file>.dump.age .
aws --endpoint-url https://storage.yandexcloud.net s3 cp s3://<bucket>/<prefix>/<YYYY>/<MM>/<file>.dump.age.sha256 .
sha256sum -c <file>.dump.age.sha256
age -d -i backup-key.txt -o restore.dump <file>.dump.age
pg_restore --no-owner --no-privileges -d "<target connection string>" restore.dump
```

Unencrypted dumps have no `.age` suffix; skip the `age` step for them.

## License

[AGPL-3.0](../LICENSE)
