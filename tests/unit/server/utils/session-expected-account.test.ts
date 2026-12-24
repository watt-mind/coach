import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getServerSession as getBaseSession } from '#auth'
import { impersonationCookies } from '../../mocks/impersonation-cookies'

const { checkRelationship, validateApiKey } = vi.hoisted(() => ({
  checkRelationship: vi.fn(),
  validateApiKey: vi.fn()
}))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: async ({ where }: any) => ({ id: where.id, deactivatedAt: null })
    }
  }
}))
vi.mock('../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: { checkRelationship }
}))
vi.mock('../../../../server/utils/repositories/oauthRepository', () => ({
  oauthRepository: { getAccessToken: vi.fn() }
}))
vi.mock('../../../../server/utils/auth-api-key', () => ({ validateApiKey }))
const { requireAuth } = await import('../../../../server/utils/auth-guard')

const COACH = 'coach-1'
const ATHLETE = 'athlete-1'
const athleteCookie = { cookie: `coach_wattz_act_as_user=${ATHLETE}` }

const write = (headers: Record<string, string>, method = 'PATCH') =>
  requireAuth({ method, context: {}, node: { req: { headers, method }, res: {} } } as any)

const refused = { statusCode: 409, data: { code: 'ACCOUNT_CHANGED' } }

describe('writes from a page that was loaded for another account', () => {
  beforeEach(() => {
    vi.mocked(getBaseSession).mockResolvedValue({ user: { id: COACH }, expires: '' } as any)
    checkRelationship.mockResolvedValue(true)
    validateApiKey.mockResolvedValue(null)
  })

  it('refuses the own page of a coach after athlete mode was opened elsewhere', async () => {
    await expect(write({ ...athleteCookie, 'x-expected-user': COACH })).rejects.toMatchObject(
      refused
    )
  })

  it('refuses an athlete page after the coach lost access', async () => {
    checkRelationship.mockResolvedValue(false)
    await expect(
      write({ ...athleteCookie, 'x-act-as-user': ATHLETE, 'x-expected-user': ATHLETE })
    ).rejects.toMatchObject(refused)
  })

  it('refuses an own admin page after impersonation was started elsewhere', async () => {
    vi.mocked(getBaseSession).mockResolvedValue({
      user: { id: 'admin-1', isAdmin: true },
      expires: ''
    } as any)
    await expect(
      write({ cookie: impersonationCookies(ATHLETE), 'x-expected-user': 'admin-1' })
    ).rejects.toMatchObject(refused)
  })

  it('accepts writes for the active account', async () => {
    await expect(write({ 'x-expected-user': COACH })).resolves.toMatchObject({ id: COACH })
    await expect(write({ ...athleteCookie, 'x-expected-user': ATHLETE })).resolves.toMatchObject({
      id: ATHLETE
    })
  })

  it('does not check reads or clients without the header', async () => {
    await expect(
      write({ ...athleteCookie, 'x-expected-user': COACH }, 'GET')
    ).resolves.toMatchObject({ id: ATHLETE })
    await expect(write(athleteCookie)).resolves.toMatchObject({ id: ATHLETE })
  })

  it('leaves API keys alone', async () => {
    vi.mocked(getBaseSession).mockResolvedValue(null as any)
    validateApiKey.mockResolvedValue({ id: 'key-owner' })
    await expect(write({ 'x-expected-user': COACH })).resolves.toMatchObject({ id: 'key-owner' })
  })
})
