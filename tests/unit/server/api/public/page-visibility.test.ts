import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildDefaultAthletePublicProfile,
  buildDefaultCoachPublicProfile
} from '../../../../../shared/public-presence'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('getRouterParam', () => 'jane')
vi.stubGlobal('readBody', async (event: any) => event.body ?? { answers: [] })
vi.stubGlobal('getHeader', () => undefined)

const { findFirst, update, session, sendEmail } = vi.hoisted(() => ({
  findFirst: vi.fn(),
  update: vi.fn(),
  session: { userId: null as string | null },
  sendEmail: vi.fn()
}))

vi.stubGlobal('getRequestIP', () => '127.0.0.1')

vi.mock('#auth', () => ({
  getServerSession: vi.fn(async () => (session.userId ? { user: { id: session.userId } } : null))
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: session.userId ?? 'visitor' }))
}))
vi.mock('../../../../../server/utils/email', () => ({ sendEmail }))
vi.mock('../../../../../server/utils/notifications', () => ({ createUserNotification: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findFirst, update },
    $transaction: (fn: any) =>
      fn({ $queryRaw: vi.fn(), user: { findUnique: async () => owner('Private'), update } })
  }
}))
vi.mock('../../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: {
    getActivePublicAthleteInviteForCoach: vi.fn(async () => null),
    createCoachingRequestForAthlete: vi.fn(async () => ({ id: 'request-1', status: 'PENDING' }))
  }
}))

function owner(visibility: string | null, deactivatedAt: Date | null = null) {
  const coachPage = buildDefaultCoachPublicProfile()
  return {
    id: 'owner-1',
    name: 'Jane',
    email: 'jane@example.com',
    visibility,
    deactivatedAt,
    coachProfileEnabled: true,
    coachProfileSlug: 'jane',
    // Stale stored copy: the user column decides.
    coachPublicPage: {
      ...coachPage,
      settings: { ...coachPage.settings, slug: 'jane', visibility: 'Public' },
      // No required answers, so the start request reaches its success path.
      startPage: { ...coachPage.startPage, form: { fields: [] } }
    },
    athleteProfileEnabled: true,
    athleteProfileSlug: 'jane',
    athletePublicPage: buildDefaultAthletePublicProfile(),
    trainingPlans: []
  }
}

const readEndpoints = {
  athlete: () => import('../../../../../server/api/public/athletes/[slug].get'),
  coach: () => import('../../../../../server/api/public/coaches/[slug].get'),
  author: () => import('../../../../../server/api/public/authors/[slug].get'),
  join: () => import('../../../../../server/api/public/coaches/[slug]/join.get'),
  start: () => import('../../../../../server/api/public/coaches/[slug]/start.get')
}

const hidden = ['Private', 'Followers Only', '', null]

const call = async (load: () => Promise<any>, event: any = {}) =>
  (await load()).default(event) as Promise<any>

beforeEach(() => {
  vi.clearAllMocks()
  session.userId = null
  ;(globalThis as any).prisma = undefined
})

describe.each(Object.entries(readEndpoints))('public %s page visibility', (_name, load) => {
  it('is served to visitors while the profile is Public', async () => {
    findFirst.mockResolvedValue(owner('Public'))

    await expect(call(load)).resolves.toBeTruthy()
  })

  it('is served to its signed-in owner while the profile is Public', async () => {
    findFirst.mockResolvedValue(owner('Public'))
    session.userId = 'owner-1'
    const { prisma } = await import('../../../../../server/utils/db')
    ;(prisma as any).coachingRelationship = { findMany: vi.fn(async () => []) }
    ;(globalThis as any).prisma = prisma

    await expect(call(load)).resolves.toBeTruthy()
  })

  it.each(hidden)('returns 404 to visitors while visibility is %j', async (visibility) => {
    findFirst.mockResolvedValue(owner(visibility))

    await expect(call(load)).rejects.toMatchObject({ statusCode: 404 })
  })

  it.each(hidden)('is served to its owner while visibility is %j', async (visibility) => {
    findFirst.mockResolvedValue(owner(visibility))
    session.userId = 'owner-1'
    const { prisma } = await import('../../../../../server/utils/db')
    ;(prisma as any).coachingRelationship = { findMany: vi.fn(async () => []) }

    await expect(call(load)).resolves.toBeTruthy()
  })

  it('returns 404 while the account is deactivated and serves again after reactivation', async () => {
    findFirst.mockResolvedValueOnce(owner('Public', new Date('2026-04-01T00:00:00Z')))
    await expect(call(load)).rejects.toMatchObject({ statusCode: 404 })
    expect(JSON.stringify(findFirst.mock.calls[0]?.[0]?.where)).toContain('"deactivatedAt":null')

    findFirst.mockResolvedValueOnce(owner('Public', null))
    await expect(call(load)).resolves.toBeTruthy()
  })
})

describe('public profile viewer ownership while acting as an athlete', () => {
  it.each([
    ['coach', readEndpoints.coach],
    ['athlete', readEndpoints.athlete]
  ])(
    'does not mark the coach as owner on %s profile while acting as another user',
    async (_, load) => {
      findFirst.mockResolvedValue(owner('Public'))
      session.userId = 'owner-1'

      const response = await call(load, {
        node: {
          req: {
            headers: { cookie: 'coach_wattz_act_as_user=athlete-1' }
          }
        }
      })

      expect(response.viewer.isOwner).toBe(false)
    }
  )
})

describe('public coach start request visibility', () => {
  const load = () => import('../../../../../server/api/public/coaches/[slug]/start/request.post')

  it('accepts a request while the profile is Public', async () => {
    findFirst.mockResolvedValue(owner('Public'))

    await expect(call(load)).resolves.toMatchObject({ success: true })
  })

  it.each(hidden)('returns 404 while visibility is %j', async (visibility) => {
    findFirst.mockResolvedValue(owner(visibility))

    await expect(call(load)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('returns 404 while the coach account is deactivated', async () => {
    findFirst.mockResolvedValue(owner('Public', new Date('2026-04-01T00:00:00Z')))

    await expect(call(load)).rejects.toMatchObject({ statusCode: 404 })
    expect(JSON.stringify(findFirst.mock.calls[0]?.[0]?.where)).toContain('"deactivatedAt":null')
  })
})

describe.each(['coach', 'athlete'])('%s contact form visibility', (role) => {
  const load = () => import('../../../../../server/api/public/contact.post')
  const send = (slug: string) =>
    call(load, {
      body: { role, slug, email: 'sam@example.com', message: 'Hello' }
    })

  it.each(hidden)('returns 404 and sends nothing while visibility is %j', async (visibility) => {
    findFirst.mockResolvedValue(owner(visibility))

    // A distinct slug per case stays clear of the submission rate limit.
    await expect(send(`jane-${visibility}`)).rejects.toMatchObject({ statusCode: 404 })
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('returns 404 and sends nothing while the account is deactivated', async () => {
    findFirst.mockResolvedValue(owner('Public', new Date('2026-04-01T00:00:00Z')))

    await expect(send(`jane-deactivated-${role}`)).rejects.toMatchObject({ statusCode: 404 })
    expect(JSON.stringify(findFirst.mock.calls[0]?.[0]?.where)).toContain('"deactivatedAt":null')
    expect(sendEmail).not.toHaveBeenCalled()
  })
})

describe('saving coach page settings', () => {
  it('leaves profile visibility alone', async () => {
    const { default: handler } =
      await import('../../../../../server/api/profile/public/coach.patch')

    await (handler as any)({ body: buildDefaultCoachPublicProfile() })

    expect(update.mock.calls[0]![0].data).not.toHaveProperty('visibility')
  })

  it.each([
    ['is omitted', {}, undefined],
    ['is chosen', { visibility: 'Public' }, 'Public']
  ])('writes legacy visibility only when it %s', async (_, body, expected) => {
    const { default: handler } = await import('../../../../../server/api/profile/public.patch')

    await (handler as any)({ body })

    expect(update.mock.calls[0]![0].data.visibility).toBe(expected)
  })
})

describe('owner settings', () => {
  it.each(['Public', 'Private', 'Followers Only'])(
    'report the user visibility %s over the stored copy',
    async (visibility) => {
      const { resolveAthletePublicProfile, resolveCoachPublicProfile } =
        await import('../../../../../server/utils/public-presence')

      expect(resolveCoachPublicProfile(owner(visibility)).settings.visibility).toBe(visibility)
      expect(resolveAthletePublicProfile(owner(visibility)).settings.visibility).toBe(visibility)
    }
  )
})
