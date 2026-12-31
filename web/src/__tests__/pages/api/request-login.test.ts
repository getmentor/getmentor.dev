import { createMocks, type MockResponse } from 'node-mocks-http'
import type { NextApiRequest, NextApiResponse } from 'next'
import mentorHandler from '@/pages/api/mentor/auth/request-login'
import adminHandler from '@/pages/api/admin/auth/request-login'
import { HttpError } from '@/lib/go-api-client'
import { logError } from '@/lib/logger'

const mockLogin = jest.fn()

jest.mock('@/lib/go-api-client', () => ({
  ...jest.requireActual('@/lib/go-api-client'),
  getGoApiClient: () => ({ mentorRequestLogin: mockLogin, adminRequestLogin: mockLogin }),
}))
jest.mock('@/lib/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  logError: jest.fn(),
  logHttpRequest: jest.fn(),
}))
jest.mock('@/lib/with-observability', () => ({ withObservability: (h: unknown) => h }))

const email = 'person@example.com'

describe.each([
  ['mentor', mentorHandler],
  ['admin', adminHandler],
])('%s request-login', (_name, handler) => {
  beforeEach(() => jest.clearAllMocks())

  async function post(): Promise<MockResponse<NextApiResponse>> {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'POST',
      body: { email },
    })
    await handler(req, res)
    return res
  }

  it('tells the person when they are rate limited', async () => {
    mockLogin.mockRejectedValue(new HttpError(429, 'Too Many Requests', 'limited'))
    const res = await post()
    expect(res.statusCode).toBe(429)
    expect(res._getJSONData().success).toBe(false)
  })

  it('hides unknown emails and never logs the email', async () => {
    mockLogin.mockRejectedValue(new HttpError(404, 'Not Found', 'not found'))
    const res = await post()
    expect(res.statusCode).toBe(200)
    expect(res._getJSONData().success).toBe(true)
    expect(logError).toHaveBeenCalledTimes(1)
    const [error, context] = (logError as jest.Mock).mock.calls[0]
    expect(`${error.message} ${JSON.stringify(context)}`).not.toContain(email)
  })
})
