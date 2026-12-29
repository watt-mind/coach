import { beforeEach, describe, expect, it, vi } from 'vitest'
import webhooksStatsHandler from '../../../../../server/api/admin/stats/webhooks.get'
import impersonateHandler from '../../../../../server/api/admin/impersonate.post'
import issueUpdateHandler from '../../../../../server/api/admin/issues/[id].put'

const {
  getServerSessionMock,
  setCookieMock,
  createImpersonationCookieMock,
  issuesRepoMock,
  createUserNotificationMock,
  prismaMock
} = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  setCookieMock: vi.fn(),
  createImpersonationCookieMock: vi.fn(),
  issuesRepoMock: { getById: vi.fn(), update: vi.fn() },
  createUserNotificationMock: vi.fn(),
  prismaMock: {
    $queryRaw: vi.fn(),
    webhookLog: {
      groupBy: vi.fn(),
      findMany: vi.fn()
    },
    user: {
      findUnique: vi.fn()
    }
  }
}))

vi.mock('h3', async (importOriginal) => {
  const actual = await importOriginal<typeof import('h3')>()
  return {
    ...actual,
    readBody: vi.fn((event: any) => Promise.resolve(event?.body || {})),
    getRouterParam: vi.fn((event: any) => event?.params?.id),
    setCookie: setCookieMock
  }
})

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: getServerSessionMock
}))

vi.mock('../../../../../server/utils/impersonation', () => ({
  createImpersonationCookie: createImpersonationCookieMock,
  IMPERSONATED_USER_COOKIE: 'auth.impersonated_user_id',
  IMPERSONATION_META_COOKIE: 'auth.impersonation_meta'
}))

vi.mock('../../../../../server/utils/repositories/issuesRepository', () => ({
  issuesRepository: issuesRepoMock
}))

vi.mock('../../../../../server/utils/notifications', () => ({
  createUserNotification: createUserNotificationMock
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: prismaMock
}))

describe('Finding 45 & 47 admin server fixes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({ user: { id: 'admin-1', isAdmin: true } })
  })

  it('buckets webhook hourlyComparison using UTC hours and UTC day boundaries', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-04-15T10:30:00.000Z'))

    prismaMock.$queryRaw
      .mockResolvedValueOnce([]) // eventsByDayRaw
      .mockResolvedValueOnce([
        { hour: new Date('2026-04-15T00:00:00.000Z'), count: BigInt(5) },
        { hour: new Date('2026-04-14T23:00:00.000Z'), count: BigInt(9) }
      ])
    prismaMock.webhookLog.groupBy.mockResolvedValue([])
    prismaMock.webhookLog.findMany.mockResolvedValue([])

    const res = await webhooksStatsHandler({} as any)

    expect(res.hourlyComparison.today[0]).toBe(5)
    expect(res.hourlyComparison.average[23]).toBe(3)

    vi.useRealTimers()
  })

  it('records original admin actor in impersonation metadata when switching impersonated user', async () => {
    getServerSessionMock.mockResolvedValue({
      user: {
        id: 'impersonated-1',
        email: 'first@example.com',
        isAdmin: true,
        originalUserId: 'admin-real',
        originalUserEmail: 'admin@example.com'
      }
    })
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'target-2',
      email: 'second@example.com'
    })
    createImpersonationCookieMock.mockReturnValue('signed-cookie')

    await impersonateHandler({
      body: { userId: 'target-2' },
      node: { req: { headers: { 'x-forwarded-proto': 'https' } } }
    } as any)

    for (const [, , , options] of setCookieMock.mock.calls) {
      expect(options).toMatchObject({ secure: true, sameSite: 'lax' })
    }

    const metaCall = setCookieMock.mock.calls.find((call) => call[1] === 'auth.impersonation_meta')
    expect(metaCall).toBeTruthy()
    expect(JSON.parse(metaCall![2])).toEqual({
      adminId: 'admin-real',
      adminEmail: 'admin@example.com',
      impersonatedUserId: 'target-2',
      impersonatedUserEmail: 'second@example.com'
    })
  })

  it.each([
    ['OPEN', 1],
    ['NEED_MORE_INFO', 0]
  ])('tells about a new status in the language of the app, before: %s', async (status, notices) => {
    const issue = { id: 'issue-1', userId: 'user-1', title: 'Sync bug' }
    createUserNotificationMock.mockClear()
    prismaMock.user.findUnique.mockResolvedValue({ uiLanguage: 'de' })
    issuesRepoMock.getById.mockResolvedValue({ ...issue, status })
    issuesRepoMock.update.mockResolvedValue({ ...issue, status: 'NEED_MORE_INFO' })

    await issueUpdateHandler({
      params: { id: 'issue-1' },
      body: { status: 'NEED_MORE_INFO' }
    } as any)

    expect(createUserNotificationMock).toHaveBeenCalledTimes(notices)
    if (notices)
      expect(createUserNotificationMock.mock.lastCall![1]).toMatchObject({
        title: 'Wir brauchen noch Informationen von dir',
        message: 'Deine Anfrage: „Sync bug“'
      })
  })
})
