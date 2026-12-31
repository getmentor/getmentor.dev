/**
 * A small in-process, fixed-window rate limit per client IP for /api/mcp.
 *
 * Assistants call the server from shared egress IPs (all Claude or ChatGPT
 * users may arrive from a handful of addresses), so the default is generous:
 * it exists to stop abuse, not to meter normal use. Tune it with
 * MCP_RATE_LIMIT_PER_MINUTE (0 turns it off).
 */

const WINDOW_MS = 60 * 1000
const DEFAULT_LIMIT_PER_MINUTE = 600
const MAX_TRACKED_CLIENTS = 10_000

interface Window {
  start: number
  count: number
}

const windows = new Map<string, Window>()

function limitPerMinute(): number {
  const raw = process.env.MCP_RATE_LIMIT_PER_MINUTE
  if (raw === undefined || raw === '') return DEFAULT_LIMIT_PER_MINUTE
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : DEFAULT_LIMIT_PER_MINUTE
}

export interface RateLimitDecision {
  allowed: boolean
  retryAfterSeconds: number
}

export function checkRateLimit(clientKey: string, now: number = Date.now()): RateLimitDecision {
  const limit = limitPerMinute()
  if (limit === 0) return { allowed: true, retryAfterSeconds: 0 }

  let window = windows.get(clientKey)
  if (!window || now - window.start >= WINDOW_MS) {
    if (windows.size >= MAX_TRACKED_CLIENTS) {
      for (const [key, w] of windows) {
        if (now - w.start >= WINDOW_MS) windows.delete(key)
      }
      if (windows.size >= MAX_TRACKED_CLIENTS) windows.clear()
    }
    window = { start: now, count: 0 }
    windows.set(clientKey, window)
  }

  window.count += 1
  if (window.count <= limit) return { allowed: true, retryAfterSeconds: 0 }
  return {
    allowed: false,
    retryAfterSeconds: Math.max(1, Math.ceil((window.start + WINDOW_MS - now) / 1000)),
  }
}

/** Test hook. */
export function resetRateLimits(): void {
  windows.clear()
}
