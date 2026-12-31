# Deployment

How to deploy GetMentor to the production VM and how to roll back. To create the VM first, see
[docs/yandex-cloud-setup.md](docs/yandex-cloud-setup.md).

- [How it works](#how-it-works)
- [Setup](#setup)
- [Deploying](#deploying)
- [Rolling back](#rolling-back)
- [GitHub Actions](#github-actions)
- [When a deploy fails](#when-a-deploy-fails)
- [One-time switch from the separate repos](#one-time-switch-from-the-separate-repos)

## How it works

You run `deploy.sh` on your machine. It builds the images, pushes them to Yandex Container Registry,
and updates the VM over SSH.

**What ships is what you have checked out**, not `origin/main`:

- **Images** are built from your working tree in `web/` and `api/`. Uncommitted changes get in, but
  the tag won't show it.
- **Infra files** (`docker-compose.yml`, `alloy/` and `backup/`) are uploaded from your current
  commit. Changes to them must be committed, or they won't be deployed.
- **`.env.production`** is uploaded to the VM as `/opt/getmentor-infra/.env`.

Don't run `git pull` on the VM. An older VM may still have a `.git` directory in
`/opt/getmentor-infra`, but nothing uses it.

### Image tags

Both images are tagged with the short commit SHA. The VM's `.env` stores one tag per service,
`FRONTEND_IMAGE_TAG` and `BACKEND_IMAGE_TAG`, so each service can be deployed separately.

There is no `latest` tag. A unique tag per commit makes sure that containers are updated, shows
which code is running, and gives you something to roll back to.

## Setup

You need Docker, Git, and:

- The JSON key of a service account that can push and pull images
- SSH access to the VM
- `infra/.env.production`

```bash
cd infra
cp .env.production.example .env.production    # then fill it in
```

This one file holds the deploy credentials, frontend build values and runtime secrets. See
[ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md). Never commit it: this repository is public.

Check that SSH works:

```bash
ssh -i <path-to-ssh-key> <user>@<vm-host> docker ps
```

## Deploying

```bash
git switch main && git pull
git status          # should be clean
cd infra
./deploy.sh
```

The script shows what it's about to build and asks for confirmation.

| Option | Effect |
|--------|--------|
| `--frontend-only`, `--skip-backend` | Build only the frontend, keep the current backend |
| `--backend-only`, `--skip-frontend` | Build only the backend, keep the current frontend |
| `--staging` | Deploy to the staging VM |

The infra files and `.env.production` are uploaded whichever services you choose.

### Steps

1. Check the configuration and log in to the registry.
2. Build the images, and push them. If a service is skipped, read its current tag from the VM.
3. Upload the infra files.
4. Upload the new environment file to the VM as `.env.new`.
5. Write the Alloy database secrets, if `POSTGRES_OBS_DSN` is set.
6. On the VM: copy `.env` to `.env.backup` and replace it with `.env.new`, pull the images, build the backup image, stop the `backup` container so that it can't
   block migrations, and run `docker-compose up -d`. Migrations run before the new backend starts.
7. Check the health of both services, then the public URL.

If step 6 or the service health checks fail, the VM goes back to `.env.backup` and the previous
images. The public URL check only prints a warning.

Compose replaces containers in place, so expect a short interruption while they restart.

### After deploying

```bash
curl https://<domain>/api/healthcheck
```

Watch error rates and latency in Grafana for a few minutes, and try the main user flows.

### Staging

`--staging` uses `VM_SSH_HOST_STAGING`, `VM_SSH_USER_STAGING` and `VM_SSH_KEY_FILE_STAGING` from
`.env.production`.

> **The rest of `.env.production` is uploaded to staging unchanged**, including `DATABASE_URL`. With
> production values in it, a staging deploy runs migrations against the production database. Replace
> them with staging values first. The final URL check also uses `DOMAIN` from this file.

### Writing migrations

A rollback doesn't revert database changes, so the previous version of the backend must keep working
with the new schema. For example, stop using a column in one deploy and drop it in a later one. See
[api/MIGRATIONS.md](../api/MIGRATIONS.md).

## Rolling back

```bash
cd infra
./rollback.sh <tag>                    # both services
./rollback.sh <tag> --frontend-only    # one service
./rollback.sh <tag> --backend-only
```

Without a tag, the script asks for one. It backs up the VM's `.env`, sets the new tags, pulls the
images, restarts the services and checks their health.

It restores application images only:

- **Database changes stay.** The `migrate` container doesn't run, because an older image fails when
  the database is at a newer version than it knows. For the same reason, don't roll back by checking
  out an old commit and running `deploy.sh`.
- **Infra files and other `.env` values stay.** To undo a change there, revert it and deploy.

`rollback.sh` works on production only and has no `--staging` option.

### Finding the tag

On the VM, in `/opt/getmentor-infra`:

```bash
grep IMAGE_TAG .env .env.backup      # current and previous
docker images | grep getmentor       # images still on the VM
```

`git log --oneline` lists candidates, but only commits that were deployed have images. Use the tag
exactly as it was pushed: short SHA from `deploy.sh`, full SHA from GitHub Actions.

### Versions from before the monorepo

Older images were tagged with commits of the separate repos, so the frontend and backend have
different tags. Roll them back one at a time:

```bash
./rollback.sh <frontend-tag> --frontend-only
./rollback.sh <backend-tag> --backend-only
```

### Rolling back by hand

If you can't run the script, do this on the VM:

```bash
cd /opt/getmentor-infra
cp .env .env.backup
nano .env                            # set FRONTEND_IMAGE_TAG and BACKEND_IMAGE_TAG
docker-compose pull frontend backend
docker-compose up -d --no-deps frontend backend
docker-compose ps
```

Edit the file rather than exporting `IMAGE_TAG`, which has no effect when the per-service tags are
set. `--no-deps` keeps `migrate` from running. If the pull is denied, log in first, as described in
[troubleshooting](docs/troubleshooting.md#image-pull-is-denied).

## GitHub Actions

[deploy.yml](../.github/workflows/deploy.yml) is an alternative to `deploy.sh`. It only runs when
started by hand; merging to `main` doesn't deploy anything.

```bash
gh workflow run deploy.yml -f service=both
```

`service` is `both`, `frontend` or `backend`. `image_tag` is optional and defaults to the full commit
SHA. It only names the images that the run builds, so it can't be used to roll back.

It uploads the same infra files and runs the same rollout as `deploy.sh`, including the automatic
rollback, but it differs in two ways:

- **It doesn't upload `.env`.** The VM must already have one, so the first deploy to a new VM has to
  use `deploy.sh`.
- **It sets fewer frontend build arguments.** There are no Faro settings and no source map upload to
  Faro or PostHog. Use `deploy.sh` for the frontend if you need them.

Add these secrets in the repository settings, and create an environment called `production`. You can
require approval for deploys there.

| Secret | Value |
|--------|-------|
| `YANDEX_REGISTRY_ID` | Container Registry ID |
| `YANDEX_SA_KEY` | Contents of the service account JSON key |
| `VM_SSH_HOST`, `VM_SSH_USER` | VM address and user |
| `VM_SSH_KEY` | Contents of the SSH private key |
| `DOMAIN` | Site domain |
| `AZURE_STORAGE_DOMAIN`, `RECAPTCHA_V2_SITE_KEY` | Frontend build values |
| `NEXT_PUBLIC_YANDEX_STORAGE_ENDPOINT`, `NEXT_PUBLIC_YANDEX_STORAGE_BUCKET`, `NEXT_PUBLIC_CDN_ENDPOINT`, `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST` | Frontend build values, shared with `ci.yml` |

Tests and linting run separately in [ci.yml](../.github/workflows/ci.yml), on pull requests and
pushes to `main`.

## When a deploy fails

| Fails at | What to check |
|----------|---------------|
| Preflight | The message names the missing variable or file. If `.env.production` can't be read, unlock 1Password |
| Registry login or push | `YANDEX_SA_KEY_FILE` and `YANDEX_REGISTRY_ID`, and that the service account can push images |
| Build | Run `docker build .` in `web/` or `api/` to see the full error |
| Upload | SSH access, and that the deploy user owns `/opt/getmentor-infra` |
| Migration | `docker logs getmentor-migrate` on the VM. Fix the migration before deploying again |
| Health check | `docker-compose logs frontend backend` on the VM |

If the output ends with "Rollback successful", the previous version is running and you can
investigate calmly. If it says "Rollback FAILED", connect to the VM and
[roll back by hand](#rolling-back-by-hand).

The automatic rollback restores `.env` and the images, but not `docker-compose.yml`, `alloy/` or
`backup/`. If one of those caused the failure, revert the commit and deploy again.

More in [docs/troubleshooting.md](docs/troubleshooting.md).

## One-time switch from the separate repos

If you worked with `getmentor.dev`, `getmentor-api` and `getmentor-infra` side by side:

1. **Stop the old dev stack**, because both use the same container names. In the old infra checkout:

   ```bash
   docker-compose -f docker-compose.yml -f docker-compose.dev.yml down
   ```

   Your local database is kept. The new stack uses the same volume, and Compose warns that it was
   created by another project.

2. **Move your env files** from the old infra checkout. They aren't in git, so they don't come with
   the clone:

   ```bash
   mv <old-infra>/.env <old-infra>/.env.production <monorepo>/infra/
   ```

   Move `backup/.env.backup` too if you have one. If your `.env.production` is a 1Password pipe,
   point 1Password at the new path instead. `.env.prod` is no longer used: make sure its values are
   in `.env.production`, then delete it.

3. **Add the GitHub secrets** [listed above](#github-actions) to this repository if you use the
   deploy workflow. They used to be in the infra repository.

4. **Deploy as usual.** The VM needs no changes. The first deploy overwrites the infra files in
   `/opt/getmentor-infra`, and leaves files that are no longer used, such as the old scripts and
   `.git`.

   Before deploying, note the current tags, in case you need to
   [roll back past the switch](#versions-from-before-the-monorepo):

   ```bash
   grep IMAGE_TAG /opt/getmentor-infra/.env    # on the VM
   ```
