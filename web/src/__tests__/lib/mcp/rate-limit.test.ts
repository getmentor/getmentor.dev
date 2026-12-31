import { checkRateLimit, resetRateLimits } from '@/lib/mcp/rate-limit'

describe('MCP rate limit', () => {
  const original = process.env.MCP_RATE_LIMIT_PER_MINUTE

  afterEach(() => {
    process.env.MCP_RATE_LIMIT_PER_MINUTE = original
    resetRateLimits()
  })

  it('allows up to the limit per window, per client', () => {
    process.env.MCP_RATE_LIMIT_PER_MINUTE = '2'
    expect(checkRateLimit('a', 0).allowed).toBe(true)
    expect(checkRateLimit('a', 1).allowed).toBe(true)
    const third = checkRateLimit('a', 2)
    expect(third.allowed).toBe(false)
    expect(third.retryAfterSeconds).toBe(60)
    expect(checkRateLimit('b', 2).allowed).toBe(true)
    expect(checkRateLimit('a', 60_000).allowed).toBe(true)
  })

  it('can be turned off', () => {
    process.env.MCP_RATE_LIMIT_PER_MINUTE = '0'
    for (let i = 0; i < 1000; i++) expect(checkRateLimit('a', i).allowed).toBe(true)
  })
})
