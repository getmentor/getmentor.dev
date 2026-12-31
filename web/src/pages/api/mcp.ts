/**
 * Public MCP endpoint: https://getmentor.dev/api/mcp
 *
 * Streamable HTTP, stateless: every request gets a fresh server instance from
 * the same factory. Serves MCP 2026-07-28 clients and 2025-era clients
 * (initialize handshake, no sessions) alike. No authentication: the tools only
 * read the public mentor catalog. See src/lib/mcp/server.ts.
 *
 * CORS is open on purpose: the data is public, no cookies or credentials are
 * read, and browser-based MCP clients (inspectors, web agents) need it. That
 * also makes the DNS-rebinding concern behind the spec's Origin check moot:
 * there is nothing on this endpoint a foreign origin could not fetch anyway.
 */

import type { NextApiRequest, NextApiResponse } from 'next'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { toNodeHandler } from '@modelcontextprotocol/node'
import { withObservability } from '@/lib/with-observability'
import { createGetMentorMcpServer } from '@/lib/mcp/server'
import { checkRateLimit } from '@/lib/mcp/rate-limit'
import { mcpRateLimited } from '@/lib/metrics'
import logger from '@/lib/logger'

// The SDK reads and validates the raw body itself.
export const config = {
  api: { bodyParser: false },
}

const MAX_BODY_BYTES = 256 * 1024

const mcpHandler = createMcpHandler(() => createGetMentorMcpServer(), {
  legacy: 'stateless',
  maxRequestBodySize: MAX_BODY_BYTES,
  onerror: (error: Error) => {
    logger.warn('MCP request rejected or failed', { error: error.message })
  },
})

const nodeHandler = toNodeHandler(mcpHandler, {
  maxRequestBodySize: MAX_BODY_BYTES,
  onerror: (error: Error) => {
    logger.error('MCP handler error', { error: error.message })
  },
})

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Mcp-Method, Mcp-Name, Last-Event-ID',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id, Mcp-Protocol-Version, WWW-Authenticate',
  'Access-Control-Max-Age': '86400',
}

function clientKey(req: NextApiRequest): string {
  const forwarded = req.headers['x-forwarded-for']
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim()
  return first || req.socket?.remoteAddress || 'unknown'
}

async function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  for (const [name, value] of Object.entries(CORS_HEADERS)) res.setHeader(name, value)
  res.setHeader('Cache-Control', 'no-store')

  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return
  }

  const decision = checkRateLimit(clientKey(req))
  if (!decision.allowed) {
    mcpRateLimited.inc()
    res.setHeader('Retry-After', String(decision.retryAfterSeconds))
    res.status(429).json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32000, message: 'Too many requests. Please retry shortly.' },
    })
    return
  }

  await nodeHandler(req, res)
}

export default withObservability(handler)
