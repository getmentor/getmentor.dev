/**
 * @jest-environment node
 *
 * Drives the real MCP server through the SDK's HTTP handler, the way the
 * /api/mcp route serves it, for both protocol eras.
 */
import { createMcpHandler } from '@modelcontextprotocol/server'
import { mentorFixtures } from '@/lib/mcp/__fixtures__/mentors'

jest.mock('@/server/mentors-data', () => ({ getAllMentors: jest.fn() }))
jest.mock('@/lib/posthog-server', () => ({ getPostHogServerClient: () => null }))

import { getAllMentors } from '@/server/mentors-data'
import { resetCatalogCache } from '@/lib/mcp/catalog'
import { createGetMentorMcpServer } from '@/lib/mcp/server'
import { WIDGET_URI } from '@/lib/mcp/widget'

const handler = createMcpHandler(() => createGetMentorMcpServer(), {
  legacy: 'stateless',
})

const LEGACY_VERSION = '2025-06-18'

interface RpcResponse {
  result?: Record<string, unknown> & {
    tools?: Array<Record<string, unknown>>
    structuredContent?: Record<string, unknown>
    isError?: boolean
    contents?: Array<Record<string, unknown>>
  }
  error?: { code: number; message: string }
}

async function readRpc(res: Response): Promise<RpcResponse> {
  const text = await res.text()
  // Legacy responses may be framed as SSE.
  const data = text.startsWith('{')
    ? text
    : text
        .split('\n')
        .find((l) => l.startsWith('data: '))
        ?.slice(6)
  return JSON.parse(data || '{}') as RpcResponse
}

async function legacyCall(
  method: string,
  params: Record<string, unknown> = {}
): Promise<RpcResponse> {
  const res = await handler.fetch(
    new Request('http://localhost/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': LEGACY_VERSION,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
  )
  expect(res.status).toBe(200)
  return readRpc(res)
}

beforeEach(() => {
  resetCatalogCache()
  ;(getAllMentors as jest.Mock).mockResolvedValue(mentorFixtures)
})

describe('GetMentor MCP server', () => {
  it('answers the 2025 initialize handshake with instructions and server info', async () => {
    const res = await legacyCall('initialize', {
      protocolVersion: LEGACY_VERSION,
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    })
    expect(res.result?.serverInfo).toMatchObject({ name: 'getmentor', title: 'GetMentor' })
    expect(String(res.result?.instructions)).toContain('read-only')
  })

  it('answers server/discover for 2026-07-28 clients', async () => {
    const res = await handler.fetch(
      new Request('http://localhost/api/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'server/discover',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'server/discover',
          params: {
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
      })
    )
    const body = await readRpc(res)
    expect(body.result?.supportedVersions).toContain('2026-07-28')
    expect(body.result?.capabilities).toMatchObject({
      extensions: { 'io.modelcontextprotocol/ui': expect.any(Object) },
    })
  })

  it('lists only read-only tools with titles and explicit annotations', async () => {
    const res = await legacyCall('tools/list')
    const tools = res.result?.tools ?? []
    expect(tools.map((t) => t.name)).toEqual([
      'search_mentors',
      'get_mentor_profile',
      'list_mentor_filters',
    ])
    for (const tool of tools) {
      expect(typeof tool.title).toBe('string')
      expect(tool.annotations).toMatchObject({
        title: tool.title,
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      })
      expect(String(tool.name).length).toBeLessThanOrEqual(64)
    }
    const search = tools.find((t) => t.name === 'search_mentors')
    expect(search?._meta).toMatchObject({ ui: { resourceUri: WIDGET_URI } })
  })

  it('searches mentors and returns structured cards', async () => {
    const res = await legacyCall('tools/call', {
      name: 'search_mentors',
      arguments: { query: 'go', max_price_rub: 5000 },
    })
    const sc = res.result?.structuredContent as { mentors: Array<{ slug: string }>; total: number }
    expect(sc.mentors.map((m) => m.slug)).toEqual(['ivan-petrov-1'])
    expect(sc.total).toBe(1)
  })

  it('rejects invalid arguments', async () => {
    const res = await legacyCall('tools/call', {
      name: 'search_mentors',
      arguments: { limit: 500 },
    })
    expect(res.result?.isError ?? Boolean(res.error)).toBe(true)
  })

  it('returns an actionable error for an unknown mentor', async () => {
    const res = await legacyCall('tools/call', {
      name: 'get_mentor_profile',
      arguments: { slug: 'nobody' },
    })
    expect(res.result?.isError).toBe(true)
    expect(JSON.stringify(res.result?.content)).toContain('search_mentors')
  })

  it('returns an actionable error when the catalog is down', async () => {
    ;(getAllMentors as jest.Mock).mockRejectedValue(new Error('Go API down'))
    const res = await legacyCall('tools/call', { name: 'search_mentors', arguments: {} })
    expect(res.result?.isError).toBe(true)
    expect(JSON.stringify(res.result?.content)).toContain('temporarily unavailable')
    expect(JSON.stringify(res.result?.content)).not.toContain('Go API down')
  })

  it('serves the mentor card widget as an MCP Apps resource', async () => {
    const res = await legacyCall('resources/read', { uri: WIDGET_URI })
    const content = res.result?.contents?.[0]
    expect(content?.mimeType).toBe('text/html;profile=mcp-app')
    expect(String(content?.text)).toContain('ui/notifications/tool-result')
    // No external scripts or styles in the view.
    expect(String(content?.text)).not.toMatch(/<script[^>]+src=|<link[^>]+href=/)
  })
})
