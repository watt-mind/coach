import { expect, it, vi } from 'vitest'

const setResponseHeaders = vi.fn()
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('setResponseHeaders', setResponseHeaders)
vi.stubGlobal('getMethod', () => 'GET')

const cors = (await import('../../../../server/middleware/cors')).default as any

it.each(['/api/workouts/upload-fit', '/api/oauth/userinfo'])(
  'lets pages of other apps call %s with a token, but not with cookies (CW-689)',
  (path) => {
    setResponseHeaders.mockClear()
    cors({ path })

    const headers = setResponseHeaders.mock.calls[0]![1]
    expect(headers['Access-Control-Allow-Origin']).toBe('*')
    expect(headers).not.toHaveProperty('Access-Control-Allow-Credentials')
  }
)

it('leaves the other routes to the same-origin rule', () => {
  setResponseHeaders.mockClear()
  cors({ path: '/api/profile' })
  expect(setResponseHeaders).not.toHaveBeenCalled()
})
