[![CI](https://github.com/getmentor/getmentor.dev/actions/workflows/ci.yml/badge.svg)](https://github.com/getmentor/getmentor.dev/actions/workflows/ci.yml)

# GetMentor

[getmentor.dev](https://getmentor.dev) is a free, open community where people in IT find mentors for 1-on-1 sessions. This repository holds the whole platform.

## Layout

| Directory | What it is |
| --- | --- |
| [`web/`](web/README.md) | Next.js 16 site (TypeScript): catalog, request forms, mentor / mentee / admin areas, public MCP server |
| [`api/`](api/README.md) | Go API: all data access, authentication, notifications |
| [`infra/`](infra/README.md) | Docker Compose stack, deploy and rollback scripts, Grafana Alloy and dashboards, database backups |
| `.github/` | CI and deploy workflows |

## Architecture

```
Browser ──> Traefik ──> web (Next.js) ──> api (Go) ──> PostgreSQL
                                             ├───────> Yandex Object Storage (profile images)
                                             └───────> notification functions (email, Telegram; called by URL)
```

Production is one Yandex Cloud VM running Docker Compose. The API has no public route: only `web` calls it. Grafana Alloy ships metrics, logs and traces to Grafana Cloud.

## Quick start

Full stack in Docker:

```bash
git clone https://github.com/getmentor/getmentor.dev.git
cd getmentor.dev/infra
cp .env.example .env    # fill in the values
./dev.sh up-d           # web :3200, api :8181, PostgreSQL :5434
./dev.sh down
```

One part at a time (each needs its own `.env`, see its README):

```bash
cd web && yarn install && yarn dev   # http://localhost:3000
cd api && make run                   # http://localhost:8081, needs PostgreSQL
```

## CI and deployment

`.github/workflows/ci.yml` runs on pull requests and pushes to `main`. It checks only the directories a change touches.

Deploy from `infra/` with `./deploy.sh`, or start the **Deploy to Yandex Cloud** workflow by hand in GitHub Actions. Roll back with `./rollback.sh <tag>`. See [infra/DEPLOYMENT.md](infra/DEPLOYMENT.md).

## Documentation

- [web/README.md](web/README.md), [MCP server](web/docs/mcp/README.md), [mentor moderation criteria](web/ABOUT.md) and [mentor FAQ](web/faq.md) (both in Russian)
- [api/README.md](api/README.md), [database migrations](api/MIGRATIONS.md)
- [infra/README.md](infra/README.md), [deployment](infra/DEPLOYMENT.md), [environment variables](infra/ENVIRONMENT_VARIABLES.md)
- [AGENTS.md](AGENTS.md): conventions for contributors and coding agents

## License

[AGPL-3.0](LICENSE), for the whole repository.
