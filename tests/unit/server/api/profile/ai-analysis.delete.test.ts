import { beforeEach, describe, expect, it, vi } from 'vitest'

const { updateMany } = vi.hoisted(() => ({ updateMany: vi.fn() }))

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('createError', (options: any) => Object.assign(new Error(options.message), options))

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn().mockResolvedValue({ user: { id: 'user-1' } })
}))
vi.mock('../../../../../server/utils/db', () => {
  const deleteMany = vi.fn().mockResolvedValue({ count: 0 })
  return { prisma: new Proxy({}, { get: () => ({ deleteMany, updateMany: deleteMany }) }) }
})
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { updateMany }
}))

const getHandler = async () =>
  (await import('../../../../../server/api/profile/ai-analysis.delete')).default

describe('DELETE /api/profile/ai-analysis', () => {
  beforeEach(() => {
    updateMany.mockReset().mockResolvedValue({ count: 3 })
  })

  it('clears the analysis of the signed-in user only', async () => {
    const handler = await getHandler()
    const result: any = await handler({} as any)

    expect(updateMany).toHaveBeenCalledWith(
      { userId: 'user-1' },
      expect.objectContaining({ aiAnalysis: null, aiAnalysisStatus: 'NOT_STARTED' })
    )
    expect(result.success).toBe(true)
    expect(result.counts.workouts).toBe(3)
  })
})

it('deletes every report except the separate athlete profile', async () => {
  const { prisma } = await import('../../../../../server/utils/db')
  await (
    await getHandler()
  )({} as any)
  expect(prisma.report.deleteMany).toHaveBeenCalledWith({
    where: { userId: 'user-1', type: { not: 'ATHLETE_PROFILE' } }
  })
})
