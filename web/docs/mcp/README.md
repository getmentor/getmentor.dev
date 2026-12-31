# GetMentor MCP server

Public, read-only MCP server that lets AI assistants (Claude, ChatGPT, Alice AI and any MCP client)
search the GetMentor mentor catalog and show mentor cards in the chat. Requests to mentors are
never made through MCP: every card links to the mentor's contact page on getmentor.dev.

- **URL:** `https://getmentor.dev/api/mcp`
- **Transport:** Streamable HTTP, stateless (no sessions)
- **Protocol:** MCP `2026-07-28` (`server/discover`, per-request `_meta`) and 2025-era clients
  (`initialize` handshake, `2024-11-05` … `2025-11-25`) from the same endpoint
- **Auth:** none — only public catalog data
- **Docs / privacy page for listings:** `https://getmentor.dev/ai` (English + Russian),
  `https://getmentor.dev/privacy#mcp` (Russian policy, section 14)

Submission material: [Claude](./claude-connector-submission.md) ·
[ChatGPT](./chatgpt-app-submission.md) · [Alice AI (RU)](./alice-plugin-submission.ru.md)

## Tools

| Tool | What it does | Annotations |
| --- | --- | --- |
| `search_mentors` | Keywords + filters (topics, topic group, experience, max price in RUB) → up to 20 mentor cards, best match first, plus total count | read-only, non-destructive, idempotent, closed world |
| `get_mentor_profile` | Full public profile by slug (about, help with, skills, price, links) | same |
| `list_mentor_filters` | Accepted topics, groups, experience levels, price levels | same |

Every mentor carries `profile_url` and `request_url` (both with `utm_source=ai_assistant&utm_medium=mcp`).
Never returned: emails, calendar links, internal ids, hidden mentors, anything about mentees.

`search_mentors` and `get_mentor_profile` link to an MCP Apps view (`ui://getmentor/mentor-cards-v1.html`,
`text/html;profile=mcp-app`): self-contained HTML (no external scripts), photo CDN as the only allowed
resource domain, follows host theme and locale (English/Russian), opens links through `ui/open-link`.
ChatGPT aliases (`openai/outputTemplate`, `openai/widgetCSP`, `openai/widgetDomain`) are set too.

## Code

Paths and commands in these docs are relative to `web/`.

| Path | Purpose |
| --- | --- |
| `src/pages/api/mcp.ts` | HTTP endpoint: CORS, rate limit, SDK handler (`createMcpHandler` + `toNodeHandler`) |
| `src/lib/mcp/server.ts` | Server factory: instructions, tools, schemas, annotations, UI resource |
| `src/lib/mcp/catalog.ts` | Catalog cache (5 min, stale-on-error), search/ranking, public card mapping |
| `src/lib/mcp/widget.ts` | Mentor card view (MCP Apps) |
| `src/lib/mcp/telemetry.ts` | Prometheus metrics + PostHog `mcp_tool_called` (no search text) |
| `src/lib/mcp/rate-limit.ts` | Per-IP fixed window, `MCP_RATE_LIMIT_PER_MINUTE` (default 600, 0 = off) |
| `src/pages/api/well-known/openai-apps-challenge.ts` | ChatGPT domain verification (`OPENAI_APPS_CHALLENGE_TOKEN`) |
| `src/pages/ai.tsx` | Public documentation + privacy notice for listings |
| `scripts/mcp-screenshots.mjs` | Renders listing screenshots from the live server |

Data comes from the Go API's existing internal endpoint (`POST /api/v1/internal/mentors`,
`only_visible: true`), the same one the website uses. Search ranks by matched terms: name, role,
company, skills and topics weigh 3, bio weighs 1; short terms (≤3 chars) match whole words, longer
ones word starts; ties keep the website's order.

## Metrics

`getmentor_mcp_tool_calls_total{tool,status}`, `getmentor_mcp_tool_duration_seconds{tool}`,
`getmentor_mcp_results_returned{tool}`, `getmentor_mcp_rate_limited_total`, plus the generic
`http_server_request_total{http_route="/api/mcp"}`. Dashboard: *GetMentor Frontend Deep Dive → MCP Server*.

## Testing

```bash
yarn test src/__tests__/lib/mcp src/__tests__/pages/api/mcp.test.ts

# Manual: MCP Inspector against local or prod
npx @modelcontextprotocol/inspector   # Transport: Streamable HTTP, URL: http://localhost:3000/api/mcp

# Raw request (2025-era client)
curl -s https://getmentor.dev/api/mcp -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' -H 'MCP-Protocol-Version: 2025-06-18' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_mentors","arguments":{"query":"golang","limit":3}}}'
```

## Rollout checklist

1. Deploy frontend + backend + infra together (the legacy `mcp.getmentor.dev` route and the Go
   `/api/internal/mcp` endpoint are removed in the same release).
2. Check `https://getmentor.dev/api/mcp` with MCP Inspector: tools list, a search, the card view.
3. Regenerate screenshots against prod (real photos):
   `npx -y -p playwright@1 node scripts/mcp-screenshots.mjs --out docs/mcp/screenshots`
4. Delete the `mcp` DNS record and the `MCP_AUTH_TOKEN` / `MCP_ALLOW_ALL` secrets.
5. Submit: Claude, ChatGPT (set `OPENAI_APPS_CHALLENGE_TOKEN` first), Alice AI.
