# Repository Guidelines

GetMentor monorepo: a mentor marketplace. Read the guide of the part you are changing:

- `web/`: Next.js 16 / TypeScript site. See [web/AGENTS.md](web/AGENTS.md).
- `api/`: Go API, the only part that touches PostgreSQL and object storage. See [api/AGENTS.md](api/AGENTS.md).
- `infra/`: Docker Compose, deploy/rollback scripts, observability, backups. See [infra/README.md](infra/README.md).
- `.github/`: workflows for all three parts.

`AGENTS.md` is the canonical file at each level; `CLAUDE.md` and `GEMINI.md` only import it.

## Where to run commands

There is no root package or build. Run everything from the part's directory:

```bash
cd web && yarn lint && npx tsc --noEmit && yarn test && yarn build
cd api && make ci
cd infra && ./dev.sh up-d      # full local stack: web :3200, api :8181, PostgreSQL :5434
```

Run the checks of every part you changed before you commit. A change to an API contract usually needs matching edits in `web/src/lib/go-api-client.ts` and `web/src/types/`; make them in the same pull request.

## Ways of working

- Create a separate branch for every feature. You may commit and push to it, but never merge to `main` without explicit permission.
- Keep commit messages short and imperative.
- Pull requests need a short description and the tests you ran.
- DO NOT CREATE .md files with summaries of your job runs.

## Security and privacy

- Never commit secrets. `.env*` files stay local; only `*.example` files are tracked. This repository is public.
- Never log emails, names or tokens.
- Request ids are capabilities: keep them out of URLs, logs, analytics and DOM attributes.
- Session replay records the DOM. Before you change UI that shows user text or emails, or any login flow, read "Privacy in the UI" in [web/AGENTS.md](web/AGENTS.md).

## Names to leave alone

The Go module path is `github.com/getmentor/getmentor-api` although the code lives in `api/`. This is deliberate.
