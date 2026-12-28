import { beforeEach, describe, expect, it, vi } from 'vitest'
import handler from '../../../../server/routes/mcp'

const { setHeaderMock, setResponseStatusMock, verifyBearerTokenMock } = vi.hoisted(() => ({
  setHeaderMock: vi.fn(),
  setResponseStatusMock: vi.fn(),
  verifyBearerTokenMock: vi.fn()
}))

vi.mock('#app/nuxt', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useRuntimeConfig: () => ({
      mcpEnabled: true,
      public: { siteUrl: 'https://coachwatts.com', version: '1.0.0' }
    })
  }
})

vi.mock('h3', async (importOriginal) => {
  const actual = await importOriginal<typeof import('h3')>()
  return {
    ...actual,
    setHeader: setHeaderMock,
    setResponseStatus: setResponseStatusMock,
    appendHeader: vi.fn(),
    readBody: vi.fn()
  }
})

vi.mock('@modelcontextprotocol/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@modelcontextprotocol/server')>()
  return {
    ...actual,
    verifyBearerToken: verifyBearerTokenMock
  }
})

describe('/mcp CORS and OPTIONS preflight', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('responds 204 with CORS headers on OPTIONS preflight without verifying bearer auth', async () => {
    const res = await handler({
      method: 'OPTIONS',
      node: { req: { headers: {} } }
    } as any)

    expect(res).toBeNull()
    expect(setResponseStatusMock).toHaveBeenCalledWith(expect.anything(), 204)
    expect(verifyBearerTokenMock).not.toHaveBeenCalled()
    expect(setHeaderMock).toHaveBeenCalledWith(
      expect.anything(),
      'Access-Control-Allow-Origin',
      '*'
    )
    expect(setHeaderMock).toHaveBeenCalledWith(
      expect.anything(),
      'Access-Control-Allow-Methods',
      'GET, POST, DELETE, OPTIONS'
    )
    expect(setHeaderMock).toHaveBeenCalledWith(
      expect.anything(),
      'Access-Control-Expose-Headers',
      'Mcp-Session-Id, WWW-Authenticate'
    )
  })
})
