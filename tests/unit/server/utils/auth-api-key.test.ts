import { afterAll, expect, it, vi } from 'vitest'
import { validateApiKey } from '../../../../server/utils/auth-api-key'

vi.stubGlobal('hashApiKey', (key: string) => `hash-${key}`)
vi.stubGlobal('prisma', {
  apiKey: {
    findUnique: vi.fn(async () => ({ id: 'key-1', expiresAt: null, user: { id: 'user-1' } })),
    update: vi.fn(async () => ({}))
  }
})
afterAll(() => {
  vi.unstubAllGlobals()
})

it('names the key that sent the request, so that its uploads can be told apart (CW-1602)', async () => {
  const event = { context: {} as any, headers: { 'x-api-key': 'secret' } }

  expect(await validateApiKey(event as any)).toEqual({ id: 'user-1' })
  expect(event.context.apiKeyId).toBe('key-1')
})
