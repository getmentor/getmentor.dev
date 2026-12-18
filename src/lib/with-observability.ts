/**
 * Simplified observability instrumentation for frontend Next.js application
 * Tracks HTTP requests, duration, and errors for remaining API routes
 */

import type { NextApiRequest, NextApiResponse } from 'next'
import type { Histogram } from 'prom-client'
import { httpRequestDuration, httpRequestTotal, activeRequests } from './metrics'
import { logHttpRequest, logError } from './logger'

type NextApiHandler = (req: NextApiRequest, res: NextApiResponse) => Promise<void> | void

/**
 * Normalize dynamic route segments to prevent cardinality explosion in metrics.
 * Converts actual IDs to route templates (e.g., /api/mentor/requests/rec123 -> /api/mentor/requests/:id)
 */
export function normalizeRoute(url: string): string {
  const path = url.split('?')[0]

  // Pattern for PostgreSQL UUIDs (8-4-4-4-12 hex format)
  // Used in: /api/mentor/requests/[id], /api/mentor/requests/[id]/status, etc.
  const normalized = path
    // Normalize /api/mentor/requests/uuid... paths
    .replace(
      /\/api\/mentor\/requests\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/,
      '/api/mentor/requests/:id'
    )
    // Normalize /api/admin/mentors/uuid... paths
    .replace(
      /\/api\/admin\/mentors\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/,
      '/api/admin/mentors/:id'
    )
    // Normalize /api/admin/requests/<id>... paths. Any segment counts as an ID so
    // arbitrary values can't create new metric series.
    .replace(/^\/api\/admin\/requests\/[^/]+/, '/api/admin/requests/:id')
    // Normalize /mentor/[slug] patterns (mentor slugs are lowercase with hyphens)
    .replace(/\/mentor\/[a-z0-9-]+(?:\/|$)/, '/mentor/:slug/')
    // Remove trailing slash for consistency
    .replace(/\/$/, '')

  return normalized || 'unknown'
}

/**
 * Whether a response being written is a Server-Sent Events stream. Checks headers passed to
 * writeHead (object or flat array form) and those already set on the response.
 */
function isEventStream(res: NextApiResponse, writeHeadArgs: unknown[]): boolean {
  const isSse = (value: unknown): boolean =>
    typeof value === 'string' && value.toLowerCase().startsWith('text/event-stream')

  if (isSse(res.getHeader('content-type'))) return true

  const headers = writeHeadArgs.find((a) => typeof a === 'object' && a !== null) as
    | Record<string, unknown>
    | unknown[]
    | undefined
  if (Array.isArray(headers)) {
    // Flat [name, value, name, value, ...] or [[name, value], ...]
    return headers.some((entry, i) =>
      Array.isArray(entry)
        ? String(entry[0]).toLowerCase() === 'content-type' && isSse(entry[1])
        : typeof entry === 'string' &&
          entry.toLowerCase() === 'content-type' &&
          isSse(headers[i + 1])
    )
  }
  if (headers) {
    return Object.entries(headers).some(
      ([name, value]) => name.toLowerCase() === 'content-type' && isSse(value)
    )
  }
  return false
}

/**
 * Higher-order function that wraps API routes with observability instrumentation
 */
export function withObservability(handler: NextApiHandler): NextApiHandler {
  return async (req: NextApiRequest, res: NextApiResponse): Promise<void> => {
    const start = Date.now()
    const route = normalizeRoute(req.url || '')
    const method = req.method || 'UNKNOWN'

    // Track active requests
    activeRequests.inc({ http_request_method: method, http_route: route })

    // Request metrics are recorded once. For streaming (SSE) responses the duration is
    // taken when headers are sent, because the stream can stay open for minutes after the
    // work is done (e.g. MCP clients holding a response open) and would otherwise show up
    // as multi-minute latency.
    let metricsRecorded = false
    const recordMetrics = (statusCode: number): void => {
      if (metricsRecorded) return
      metricsRecorded = true
      const duration = (Date.now() - start) / 1000 // Convert to seconds
      httpRequestDuration.observe(
        { http_request_method: method, http_route: route, http_response_status_code: statusCode },
        duration
      )
      httpRequestTotal.inc({
        http_request_method: method,
        http_route: route,
        http_response_status_code: statusCode,
      })
    }

    const originalWriteHead = res.writeHead.bind(res) as (...args: unknown[]) => NextApiResponse
    res.writeHead = ((...args: unknown[]) => {
      const result = originalWriteHead(...args)
      if (isEventStream(res, args)) {
        recordMetrics(res.statusCode)
      }
      return result
    }) as NextApiResponse['writeHead']

    // Patch res.end to capture status code and duration
    const originalEnd = res.end.bind(res)

    res.end = ((...args: Parameters<typeof originalEnd>) => {
      const statusCode = res.statusCode
      const duration = (Date.now() - start) / 1000 // Convert to seconds

      // Record metrics (no-op if already recorded for a streaming response)
      recordMetrics(statusCode)
      activeRequests.dec({ http_request_method: method, http_route: route })

      // Log the request
      logHttpRequest(req, res, duration * 1000) // Convert back to ms for logging

      return originalEnd(...args)
    }) as NextApiResponse['end']

    try {
      // Call the actual handler
      await handler(req, res)
    } catch (error) {
      // Log the error
      if (error instanceof Error) {
        logError(error, {
          method,
          route,
          url: req.url,
        })
      }

      // Re-throw to let Next.js handle it
      throw error
    }
  }
}

interface MetricLabels {
  [key: string]: string | number
}

/**
 * Helper to measure async operations with metrics
 */
export async function measureAsync<T>(
  metric: Histogram<string>,
  labels: MetricLabels,
  operation: () => Promise<T>
): Promise<T> {
  const end = metric.startTimer(labels)
  try {
    const result = await operation()
    end()
    return result
  } catch (error) {
    end()
    throw error
  }
}

/**
 * Helper to measure sync operations with metrics
 */
export function measureSync<T>(
  metric: Histogram<string>,
  labels: MetricLabels,
  operation: () => T
): T {
  const end = metric.startTimer(labels)
  try {
    const result = operation()
    end()
    return result
  } catch (error) {
    end()
    throw error
  }
}
