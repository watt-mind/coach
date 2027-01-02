import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  baseSessionMock,
  sessionFindUniqueMock,
  sessionDeleteManyMock,
  userFindUniqueMock,
  checkRelationshipMock,
  deleteCookieMock
} = vi.hoisted(() => ({
  baseSessionMock: vi.fn(),
  sessionFindUniqueMock: vi.fn(),
  sessionDeleteManyMock: vi.fn(),
  userFindUniqueMock: vi.fn(),
  checkRelationshipMock: vi.fn(),
  deleteCookieMock: vi.fn()
}))

vi.mock('#auth', () => ({
  getServerSession: (...args: unknown[]) => baseSessionMock(...args)
}))

vi.mock('h3', () => ({
  defineEventHandler: (fn: any) => fn,
  getHeader: (event: any, name: string) =>
    event?.headers?.[name] ?? event?.headers?.[name.toLowerCase()],
  getCookie: (event: any, name: string) => event?.cookies?.[name],
  deleteCookie: (...args: unknown[]) => deleteCookieMock(...args),
  sendRedirect: vi.fn((_event: any, url: string, status: number) => ({ redirect: url, status })),
  createError: (err: {
    statusCode: number
    message?: string
    statusMessage?: string
    data?: any
  }) => Object.assign(new Error(err.message || err.statusMessage || 'Error'), err)
}))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    session: {
      findUnique: (...args: unknown[]) => sessionFindUniqueMock(...args),
      deleteMany: (...args: unknown[]) => sessionDeleteManyMock(...args)
    },
    user: {
      findUnique: (...args: unknown[]) => userFindUniqueMock(...args)
    }
  }
}))

vi.mock('../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: {
    checkRelationship: (...args: unknown[]) => checkRelationshipMock(...args)
  }
}))

vi.mock('../../../../server/utils/repositories/oauthRepository', () => ({
  oauthRepository: {
    getAccessToken: vi.fn().mockResolvedValue(null)
  }
}))

vi.mock('../../../../server/utils/auth-api-key', () => ({
  validateApiKey: vi.fn().mockResolvedValue(null)
}))

const { default: authMiddleware } = await import('../../../../server/middleware/auth')
const { getCachedSessionLookup, SESSION_LOOKUP_SELECT } =
  await import('../../../../server/utils/session-lookup')
const { getServerSession } = await import('../../../../server/utils/session')
const { requireAuth } = await import('../../../../server/utils/auth-guard')
const { getEffectiveUserId } = await import('../../../../server/utils/coaching')

describe('session lookup deduplication and auth middleware (CW-1316)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionDeleteManyMock.mockResolvedValue({ count: 1 })
    checkRelationshipMock.mockResolvedValue(true)
  })

  it('caches the lean session lookup on event.context for active users', async () => {
    const row = {
      sessionToken: 'tok-1',
      userId: 'user-1',
      expires: new Date(Date.now() + 60_000),
      user: {
        id: 'user-1',
        name: 'Athlete',
        email: 'a@example.com',
        emailVerified: null,
        image: null,
        isAdmin: false,
        timezone: 'UTC',
        language: 'English',
        uiLanguage: 'en',
        termsAcceptedAt: null,
        deactivatedAt: null
      }
    }
    sessionFindUniqueMock.mockResolvedValue(row)

    const event = {
      path: '/api/workouts',
      cookies: { 'next-auth.session-token': 'tok-1' },
      context: {}
    } as any

    await authMiddleware(event)

    expect(sessionFindUniqueMock).toHaveBeenCalledWith({
      where: { sessionToken: 'tok-1' },
      select: SESSION_LOOKUP_SELECT
    })
    expect(getCachedSessionLookup(event, 'tok-1')).toEqual({ token: 'tok-1', row })
    expect(deleteCookieMock).not.toHaveBeenCalled()
  })

  it('deletes __Secure- cookie with secure: true and blocks deactivated users immediately', async () => {
    sessionFindUniqueMock.mockResolvedValue({
      sessionToken: 'tok-deactivated',
      userId: 'user-deactivated',
      expires: new Date(Date.now() + 60_000),
      user: { id: 'user-deactivated', deactivatedAt: new Date('2026-12-01T00:00:00Z') }
    })

    const event = {
      path: '/api/workouts',
      cookies: { '__Secure-next-auth.session-token': 'tok-deactivated' },
      context: {}
    } as any

    await expect(authMiddleware(event)).rejects.toMatchObject({ statusCode: 401 })

    expect(sessionDeleteManyMock).toHaveBeenCalledWith({ where: { userId: 'user-deactivated' } })
    expect(deleteCookieMock).toHaveBeenCalledWith(event, 'next-auth.session-token', { path: '/' })
    expect(deleteCookieMock).toHaveBeenCalledWith(event, '__Secure-next-auth.session-token', {
      path: '/',
      secure: true
    })
  })

  it('resolves session once per request and reuses event.context.user in getEffectiveUserId', async () => {
    baseSessionMock.mockResolvedValue({
      user: {
        id: 'user-1',
        email: 'a@example.com',
        isAdmin: false,
        deactivatedAt: null
      },
      expires: ''
    })
    userFindUniqueMock.mockResolvedValue({
      id: 'user-1',
      email: 'a@example.com',
      deactivatedAt: null
    })

    const event = {
      path: '/api/workouts',
      method: 'GET',
      headers: {},
      cookies: {},
      context: {}
    } as any

    const s1 = await getServerSession(event)
    const s2 = await getServerSession(event)
    const authUser = await requireAuth(event)
    const effectiveId = await getEffectiveUserId(event)

    expect(s1?.user?.id).toBe('user-1')
    expect(s2?.user?.id).toBe('user-1')
    expect(authUser.id).toBe('user-1')
    expect(effectiveId).toBe('user-1')
    // Only one base session lookup across all 4 calls, and no redundant deactivatedAt User query
    expect(baseSessionMock).toHaveBeenCalledTimes(1)
    expect(userFindUniqueMock).toHaveBeenCalledTimes(1)
  })

  it('re-checks deactivation and coaching relationship on the very next request', async () => {
    baseSessionMock.mockResolvedValue({
      user: { id: 'coach-1', email: 'coach@example.com', isAdmin: false, deactivatedAt: null },
      expires: ''
    })
    userFindUniqueMock.mockResolvedValue({
      id: 'athlete-1',
      name: 'Athlete',
      email: 'athlete@example.com',
      deactivatedAt: null
    })

    // Request 1: coaching access active
    const req1 = {
      method: 'GET',
      headers: { 'x-act-as-user': 'athlete-1' },
      cookies: {},
      context: {}
    } as any
    expect((await getServerSession(req1))?.user?.id).toBe('athlete-1')
    // requireAuth reuses targetUser cached in session.ts instead of re-fetching User
    await requireAuth(req1)
    expect(userFindUniqueMock).toHaveBeenCalledTimes(1)

    // Request 2: coaching access revoked -> immediately falls back to coach's own account
    checkRelationshipMock.mockResolvedValueOnce(false)
    const req2 = {
      method: 'GET',
      headers: { 'x-act-as-user': 'athlete-1' },
      cookies: {},
      context: {}
    } as any
    expect((await getServerSession(req2))?.user?.id).toBe('coach-1')

    // Request 3: user deactivated -> immediately returns null
    baseSessionMock.mockResolvedValueOnce({
      user: {
        id: 'coach-1',
        email: 'coach@example.com',
        isAdmin: false,
        deactivatedAt: '2026-12-25T00:00:00.000Z'
      },
      expires: ''
    })
    const req3 = { method: 'GET', headers: {}, cookies: {}, context: {} } as any
    expect(await getServerSession(req3)).toBeNull()
  })

  it('keeps services out of developer accounts, also for a coach who acts as one', async () => {
    const connect = (path: string, user: object, headers = {}) => {
      baseSessionMock.mockResolvedValue({ user: { id: 'coach-1', deactivatedAt: null } })
      userFindUniqueMock.mockResolvedValue({ id: 'athlete-1', ...user })
      return getServerSession({ path, headers, cookies: {}, context: {} } as any)
    }
    const developer = { developerStatementAcceptedAt: new Date(), healthConsentAcceptedAt: null }
    const athlete = { ...developer, healthConsentAcceptedAt: new Date() }
    const actAs = { 'x-act-as-user': 'athlete-1' }
    const refused = { statusCode: 403 }

    const path = '/api/integrations/intervals'
    await expect(connect(path, developer)).rejects.toMatchObject(refused)
    await expect(connect(`${path}/?x=a.js`, developer)).rejects.toMatchObject(refused)
    await expect(connect(path, developer, actAs)).rejects.toMatchObject(refused)
    await expect(connect(path, athlete, actAs)).resolves.toBeTruthy()
    await expect(connect('/api/workouts', developer)).resolves.toBeTruthy()
    expect(userFindUniqueMock.mock.calls.at(-2)![0].where).toEqual({ id: 'athlete-1' })
  })
})
