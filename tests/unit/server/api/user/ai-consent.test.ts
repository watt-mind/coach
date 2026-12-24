import { beforeEach, describe, expect, it, vi } from 'vitest'

import { requireAuth } from '../../../../../server/utils/auth-guard'
import { prisma } from '../../../../../server/utils/db'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)

vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => ({ prisma: { user: { update: vi.fn() } } }))

const put = async (event: any) =>
  (await import('../../../../../server/api/user/ai-consent.put')).default(event)

describe('/api/user/ai-consent', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({
      id: 'user-1',
      aiConsentGranted: null,
      aiConsentVersion: null,
      aiConsentUpdatedAt: null
    } as any)
    vi.mocked(prisma.user.update).mockImplementation((async ({ data }: any) => data) as any)
  })

  it('answers null for an athlete who was never asked', async () => {
    const { default: get } = await import('../../../../../server/api/user/ai-consent.get')

    await expect(get({} as any)).resolves.toEqual({
      granted: null,
      version: null,
      updatedAt: null
    })
    expect(requireAuth).toHaveBeenCalledWith(expect.anything(), ['profile:read'])
  })

  it.each([true, false])('stores granted=%s with the version of the text', async (granted) => {
    const answer = await put({
      context: { authType: 'oauth' },
      body: { granted, version: '1' }
    })

    expect(answer).toEqual({ granted, version: '1', updatedAt: expect.any(Date) })
    expect(requireAuth).toHaveBeenCalledWith(expect.anything(), ['profile:write'], {
      allowOAuth: 'official'
    })
    expect(vi.mocked(prisma.user.update).mock.calls[0]![0].where).toEqual({ id: 'user-1' })
  })

  it('refuses an answer without a clear yes or no', async () => {
    await expect(put({ context: {}, body: { version: '1' } })).rejects.toMatchObject({
      statusCode: 400
    })
    expect(prisma.user.update).not.toHaveBeenCalled()
  })

  it('refuses a coach who acts as the athlete', async () => {
    await expect(
      put({
        context: { authType: 'session', session: { user: { isCoaching: true } } },
        body: { granted: true, version: '1' }
      })
    ).rejects.toMatchObject({ statusCode: 403 })
    expect(prisma.user.update).not.toHaveBeenCalled()
  })
})
