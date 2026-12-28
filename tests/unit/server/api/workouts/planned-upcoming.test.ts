import { beforeEach, describe, expect, it, vi } from 'vitest'

const list = vi.fn(async (..._args: any[]) => [] as unknown[])

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { email: 'athlete@example.com' } }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { user: { findUnique: vi.fn(async () => ({ id: 'u1', timezone: 'UTC' })) } }
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: { list }
}))

describe('upcoming planned workouts', () => {
  beforeEach(() => {
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  })

  it('leaves out skipped sessions before the limit applies', async () => {
    const { default: handler } =
      await import('../../../../../server/api/workouts/planned/upcoming.get')
    await (handler as any)({})

    expect(list.mock.calls[0]![1]).toMatchObject({
      limit: 10,
      where: { completed: false, completionStatus: { not: 'SKIPPED' } }
    })
  })

  it('starts both lists before waiting for either result', async () => {
    const { default: handler } =
      await import('../../../../../server/api/workouts/planned/upcoming.get')
    list.mockReset()
    let started = 0
    let firstWave = 0
    list.mockImplementation(async () => {
      started++
      await Promise.resolve()
      if (!firstWave) firstWave = started
      return []
    })
    await (handler as any)({})
    expect(firstWave).toBe(2)
  })

  it('adds the next training sessions when rest days fill the first rows (CW-1441)', async () => {
    const rest = Array.from({ length: 10 }, (_, i) => ({ id: `rest-${i}`, type: 'Rest' }))
    list.mockReset()
    list.mockResolvedValueOnce(rest).mockResolvedValueOnce([{ id: 'ride', type: 'Ride' }])
    const { default: handler } =
      await import('../../../../../server/api/workouts/planned/upcoming.get')
    const { workouts } = await (handler as any)({})

    expect(list.mock.calls[1]![1]).toMatchObject({
      limit: 3,
      where: { completed: false, OR: [{ type: null }, { type: { not: 'Rest' } }] }
    })
    expect(workouts.map((w: any) => w.id)).toEqual([...rest.map((w) => w.id), 'ride'])
  })
})
