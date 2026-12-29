import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getServerSessionMock, folderFindFirstMock, planCreateMock } = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  folderFindFirstMock: vi.fn(),
  planCreateMock: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)

vi.mock('../../../../../../server/utils/session', () => ({
  getServerSession: getServerSessionMock
}))
vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    $transaction: async function (run: (tx: unknown) => Promise<unknown>) {
      return run(this)
    },
    $queryRaw: vi.fn(),
    trainingPlanFolder: { findFirst: folderFindFirstMock },
    trainingPlan: { create: planCreateMock }
  }
}))

describe('POST /api/library/plans folderId and ownerScope', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    planCreateMock.mockImplementation(async ({ data }: any) => ({ id: 'plan-1', ...data }))
  })

  it('persists an owned folderId on the created plan template', async () => {
    getServerSessionMock.mockResolvedValue({ user: { id: 'user-1' } })
    folderFindFirstMock.mockResolvedValue({ id: 'folder-1' })

    const { default: handler } =
      await import('../../../../../../server/api/library/plans/index.post')
    const result = await handler({
      body: { name: 'Build Block', folderId: 'folder-1' }
    } as any)

    expect(folderFindFirstMock).toHaveBeenCalledWith({
      where: { id: 'folder-1', userId: 'user-1' },
      select: { id: true }
    })
    expect(result.folderId).toBe('folder-1')
  })

  it('rejects a folderId not owned by the target library owner', async () => {
    getServerSessionMock.mockResolvedValue({ user: { id: 'user-1' } })
    folderFindFirstMock.mockResolvedValue(null)

    const { default: handler } =
      await import('../../../../../../server/api/library/plans/index.post')

    await expect(
      handler({ body: { name: 'Build Block', folderId: 'foreign-folder' } } as any)
    ).rejects.toMatchObject({ statusCode: 404 })
    expect(planCreateMock).not.toHaveBeenCalled()
  })

  it('creates under the coach account when ownerScope is coach in acting-as mode', async () => {
    getServerSessionMock.mockResolvedValue({
      user: { id: 'athlete-1', originalUserId: 'coach-1', isCoaching: true }
    })

    const { default: handler } =
      await import('../../../../../../server/api/library/plans/index.post')
    const result = await handler({
      body: { name: 'Coach Plan', ownerScope: 'coach' }
    } as any)

    expect(result.userId).toBe('coach-1')
  })
})
