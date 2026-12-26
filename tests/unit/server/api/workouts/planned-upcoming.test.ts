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
})
