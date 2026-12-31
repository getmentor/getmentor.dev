# GetMentor web

The [getmentor.dev](https://getmentor.dev) site: Next.js 16 (pages router), TypeScript, Tailwind CSS. It is a thin client: all data goes through the Go API in [`../api`](../api/README.md).

## Setup

You need Node 22.x, yarn and a running Go API.

```bash
yarn install
cp .env.example .env
yarn dev              # http://localhost:3000
```

In `.env`, set at least:

- `NEXT_PUBLIC_GO_API_URL`: `http://localhost:8181` for the API in the Docker stack (`infra/dev.sh`), `http://localhost:8081` for `make run` in `api/`
- `GO_API_INTERNAL_TOKEN`: the same value as `INTERNAL_MENTORS_API` in the API

Mentor photos also need an image host: `NEXT_PUBLIC_CDN_ENDPOINT`, or `NEXT_PUBLIC_YANDEX_STORAGE_ENDPOINT` with `NEXT_PUBLIC_YANDEX_STORAGE_BUCKET`. For the rest, see [`.env.example`](.env.example) and [`src/types/env.d.ts`](src/types/env.d.ts). `NEXT_PUBLIC_*` values are fixed at build time.

## Commands

```bash
yarn dev                # development server
yarn build              # production build
yarn start              # production server, 512 MB heap
yarn lint               # ESLint on src/
npx tsc --noEmit        # type check
yarn test               # Jest; also --watch, --coverage
./docker-build-test.sh  # build the Docker image with values from .env
```

Run the image with `docker run -p 3000:3000 --env-file .env getmentor:multi-stage-test`.

## Structure

| Path | Contents |
| --- | --- |
| `src/pages/` | Pages; `src/pages/api/` holds the API routes, mostly proxies to the Go API |
| `src/components/` | UI, forms, layout, mentor / mentee / admin components, hooks |
| `src/lib/` | Go API client, logging, metrics, tracing, analytics, MCP server |
| `src/server/` | Server-side mentor data access |
| `src/types/`, `src/config/` | Shared types; filters, SEO, constants |
| `src/__tests__/` | Most tests; a few sit next to the code |

## More

- [AGENTS.md](AGENTS.md): conventions, privacy rules, checks before a commit
- [docs/mcp/](docs/mcp/README.md): public MCP server at `/api/mcp`
- [ABOUT.md](ABOUT.md): mentor moderation criteria (Russian)
- [faq.md](faq.md): FAQ for mentors (Russian)
- [Deployment](../infra/DEPLOYMENT.md)
