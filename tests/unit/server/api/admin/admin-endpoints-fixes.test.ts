import { beforeEach, describe, expect, it, vi } from 'vitest'
import envHandler from '../../../../../server/api/admin/debug/env.get'
import issueDetailHandler from '../../../../../server/api/admin/issues/[id].get'
import operationsHandler from '../../../../../server/api/admin/stats/llm/operations.get'

const { getServerSessionMock, issuesRepoMock, prismaMock } = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  issuesRepoMock: {
    getById: vi.fn()
  },
  prismaMock: {
    $queryRaw: vi.fn()
  }
}))

vi.mock('h3', async (importOriginal) => {
  const actual = await importOriginal<typeof import('h3')>()
  return {
    ...actual,
    getQuery: vi.fn((event: any) => event?.query || {}),
    getRouterParam: vi.fn((event: any) => event?.params?.id)
  }
})

vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => ({ public: { siteUrl: 'https://coachwatts.com' } })
}))

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: getServerSessionMock
}))

vi.mock('../../../../../server/utils/repositories/issuesRepository', () => ({
  issuesRepository: issuesRepoMock
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: prismaMock
}))

describe('admin endpoint correctness fixes (env, issue detail, llm operations)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { siteUrl: 'https://coachwatts.com' } }))
    getServerSessionMock.mockResolvedValue({ user: { id: 'admin-1', isAdmin: true } })
  })

  it('returns system info under the system key from /api/admin/debug/env', async () => {
    const res = await envHandler({} as any)
    expect(res).toHaveProperty('system.nodeVersion')
    expect(res).toHaveProperty('system.cpus')
    expect(res).not.toHaveProperty('instructions')
  })

  it('requests admin visibility on /api/admin/issues/[id]', async () => {
    issuesRepoMock.getById.mockResolvedValue({ id: 'issue-1', comments: [] })
    const res = await issueDetailHandler({ params: { id: 'issue-1' } } as any)
    expect(issuesRepoMock.getById).toHaveBeenCalledWith('issue-1', undefined, true)
    expect(res).toEqual({ id: 'issue-1', comments: [] })
  })

  it('filters dailyCosts by the selected period range on /api/admin/stats/llm/operations', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-04-15T10:00:00.000Z'))

    const queries: Array<{ sql: string; values: any[] }> = []
    prismaMock.$queryRaw.mockImplementation((strings: TemplateStringsArray, ...values: any[]) => {
      queries.push({ sql: strings.join('?'), values })
      return Promise.resolve([])
    })

    await operationsHandler({ query: { period: 'yesterday' } } as any)

    expect(queries).toHaveLength(3)
    const dailyCostQuery = queries[2]!
    expect(dailyCostQuery.values[0]).toEqual(new Date('2026-04-14T00:00:00.000Z'))
    // Second parameter is the Prisma.sql fragment for AND "createdAt" < todayStart
    expect(dailyCostQuery.values[1]).toBeTruthy()
    expect(JSON.stringify(dailyCostQuery.values[1])).toContain('2026-04-15T00:00:00.000Z')

    vi.useRealTimers()
  })
})
