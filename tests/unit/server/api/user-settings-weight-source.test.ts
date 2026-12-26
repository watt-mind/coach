import { beforeEach, describe, expect, it, vi } from 'vitest'

const { readBodyMock, follow } = vi.hoisted(() => ({
  readBodyMock: vi.fn(),
  follow: vi.fn(async (_userId: string, write: () => Promise<unknown>) => write())
}))

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('readBody', readBodyMock)
vi.stubGlobal('createError', (options: any) => Object.assign(new Error(options.message), options))
vi.mock('../../../../server/utils/session', () => ({
  getServerSession: vi.fn().mockResolvedValue({ user: { id: 'user-1' } })
}))
vi.mock('../../../../server/utils/db', () => {
  const prisma = {
    $transaction: (run: (tx: any) => unknown) => run(prisma),
    $queryRaw: vi.fn(),
    user: {
      findUnique: vi.fn().mockResolvedValue({ dashboardSettings: {} }),
      update: vi.fn().mockResolvedValue({ dashboardSettings: {} })
    }
  }
  return { prisma }
})
vi.mock('../../../../server/utils/athleteMetricsService', () => ({
  athleteMetricsService: { withFuelingFollowingWeight: follow }
}))

async function patch(dashboardSettings: Record<string, unknown>) {
  readBodyMock.mockResolvedValue({ dashboardSettings })
  const handler = (await import('../../../../server/api/user/settings.patch')).default
  await handler({} as any)
}

describe('PATCH /api/user/settings', () => {
  beforeEach(() => vi.clearAllMocks())

  it('has fueling follow a changed preferred weight source', async () => {
    await patch({ bodyMetrics: { preferredSources: { weight: 'manual' } } })
    expect(follow).toHaveBeenCalledWith('user-1', expect.any(Function))
  })

  it('leaves fueling alone for other settings', async () => {
    await patch({ fitnessCharts: {} })
    expect(follow).not.toHaveBeenCalled()
  })
})
