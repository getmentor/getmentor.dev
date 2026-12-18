import type { NextApiRequest, NextApiResponse } from 'next'

const observe = jest.fn()
const inc = jest.fn()
const dec = jest.fn()

jest.mock('@/lib/metrics', () => ({
  httpRequestDuration: { observe: (...a: unknown[]) => observe(...a) },
  httpRequestTotal: { inc: (...a: unknown[]) => inc(...a) },
  activeRequests: { inc: jest.fn(), dec: (...a: unknown[]) => dec(...a) },
}))
jest.mock('@/lib/logger', () => ({ logHttpRequest: jest.fn(), logError: jest.fn() }))

import { withObservability } from '@/lib/with-observability'

function makeRes(): NextApiResponse {
  const headers: Record<string, string> = {}
  const res = {
    statusCode: 200,
    getHeader: (n: string) => headers[n.toLowerCase()],
    writeHead(status: number, h?: Record<string, string>) {
      res.statusCode = status
      for (const [k, v] of Object.entries(h ?? {})) headers[k.toLowerCase()] = v
      return res
    },
    end: jest.fn(),
  }
  return res as unknown as NextApiResponse
}

const req = { url: '/api/mcp', method: 'POST', headers: {} } as unknown as NextApiRequest

describe('withObservability', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
  })
  afterEach(() => jest.useRealTimers())

  it('records a normal response duration when the response ends', async () => {
    const res = makeRes()
    await withObservability(async (_req, r) => {
      jest.advanceTimersByTime(2000)
      r.end('ok')
    })(req, res)

    expect(observe).toHaveBeenCalledTimes(1)
    expect(observe.mock.calls[0][1]).toBeCloseTo(2, 1)
    expect(inc).toHaveBeenCalledTimes(1)
    expect(dec).toHaveBeenCalledTimes(1)
  })

  it('records SSE duration at header time, not when the stream closes', async () => {
    const res = makeRes()
    await withObservability(async (_req, r) => {
      jest.advanceTimersByTime(50)
      r.writeHead(200, { 'Content-Type': 'text/event-stream' })
      jest.advanceTimersByTime(295_000) // client holds the stream open
      r.end()
    })(req, res)

    expect(observe).toHaveBeenCalledTimes(1)
    expect(observe.mock.calls[0][1]).toBeCloseTo(0.05, 2)
    expect(inc).toHaveBeenCalledTimes(1) // not double-counted at end
    expect(dec).toHaveBeenCalledTimes(1)
  })
})
