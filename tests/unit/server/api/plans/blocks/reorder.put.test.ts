import { beforeEach, describe, expect, it, vi } from 'vitest'

import { requireAuth } from '../../../../../../server/utils/auth-guard'
import { prisma } from '../../../../../../server/utils/db'
import { trainingPlanRepository } from '../../../../../../server/utils/repositories/trainingPlanRepository'
import { trainingBlockRepository } from '../../../../../../server/utils/repositories/trainingBlockRepository'
import {
  markMovedPlannedWorkouts,
  queueMovedPlannedWorkouts
} from '../../../../../../server/utils/planned-workout-service'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params?.[name])
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message || err.statusMessage)
  ;(error as any).statusCode = err.statusCode
  return error
})

vi.mock('../../../../../../server/utils/plans/moved-sessions', () => ({
  findOtherDays: vi.fn(async () => new Map())
}))
vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn()
}))

vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(async () => []),
    $executeRaw: vi.fn()
  }
}))

vi.mock('../../../../../../server/utils/repositories/trainingPlanRepository', () => ({
  trainingPlanRepository: {
    getById: vi.fn()
  }
}))

vi.mock('../../../../../../server/utils/repositories/trainingBlockRepository', () => ({
  trainingBlockRepository: {
    update: vi.fn(),
    updateMany: vi.fn(),
    list: vi.fn()
  }
}))

vi.mock('../../../../../../server/utils/plans/replaced-plans', () => ({
  clearDaysTakenOver: vi.fn(async () => 0)
}))
vi.mock('../../../../../../server/utils/planned-workout-service', () => ({
  endGeneratedWeeks: vi.fn(),
  markMovedPlannedWorkouts: vi.fn(async () => []),
  queueMovedPlannedWorkouts: vi.fn(),
  processQueuedRemovals: vi.fn()
}))

vi.mock('../../../../../../server/utils/date', () => ({
  getUserTimezone: vi.fn(async () => 'UTC'),
  getUserLocalDate: vi.fn(() => new Date('2026-01-01T00:00:00.000Z'))
}))

const getHandler = async () => {
  const mod = await import('../../../../../../server/api/plans/[id]/blocks/reorder.put')
  return mod.default
}

describe('PUT /api/plans/:id/blocks/reorder IDOR', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'attacker-1' } as any)
    vi.mocked(trainingPlanRepository.getById).mockResolvedValue({
      id: 'plan-attacker',
      userId: 'attacker-1',
      status: 'ACTIVE',
      startDate: new Date('2026-01-05T00:00:00.000Z'),
      blocks: [
        {
          id: 'block-attacker-a',
          order: 0,
          startDate: new Date('2026-01-05T00:00:00.000Z'),
          durationWeeks: 2,
          weeks: []
        },
        {
          id: 'block-attacker-b',
          order: 1,
          startDate: new Date('2026-01-19T00:00:00.000Z'),
          durationWeeks: 2,
          weeks: []
        }
      ]
    } as any)
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => fn(prisma))
    vi.mocked(trainingBlockRepository.list).mockResolvedValue([])
  })

  it('rejects a foreign block id and never mutates it', async () => {
    const handler = await getHandler()

    await expect(
      handler({
        params: { id: 'plan-attacker' },
        body: {
          blocks: [
            { id: 'block-attacker-a', order: 0 },
            { id: 'block-victim', order: 1 }
          ]
        }
      } as any)
    ).rejects.toMatchObject({ statusCode: 404, message: 'Block not found' })

    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(trainingBlockRepository.updateMany).not.toHaveBeenCalled()
    expect(trainingBlockRepository.update).not.toHaveBeenCalled()
  })

  it('reorders only blocks that belong to the ownership-verified plan', async () => {
    vi.mocked(trainingBlockRepository.list).mockResolvedValue([
      {
        id: 'block-attacker-b',
        order: 0,
        startDate: new Date('2026-01-19T00:00:00.000Z'),
        durationWeeks: 2,
        weeks: []
      },
      {
        id: 'block-attacker-a',
        order: 1,
        startDate: new Date('2026-01-05T00:00:00.000Z'),
        durationWeeks: 2,
        weeks: []
      }
    ] as any)

    const handler = await getHandler()

    const result = await handler({
      params: { id: 'plan-attacker' },
      body: {
        blocks: [
          { id: 'block-attacker-b', order: 0 },
          { id: 'block-attacker-a', order: 1 }
        ]
      }
    } as any)

    expect(result).toEqual({ success: true })
    // The athlete and the plan are locked before anything is read or changed.
    const locks = vi.mocked(prisma.$queryRaw).mock.calls.map(([sql]) => String(sql))
    expect(locks[0]).toContain('"User"')
    expect(locks[1]).toContain('FOR UPDATE')
    expect(trainingBlockRepository.updateMany).toHaveBeenCalledWith(
      { id: 'block-attacker-b', trainingPlanId: 'plan-attacker' },
      { order: 0 },
      prisma
    )
    expect(trainingBlockRepository.updateMany).toHaveBeenCalledWith(
      { id: 'block-attacker-a', trainingPlanId: 'plan-attacker' },
      { order: 1 },
      prisma
    )
  })

  it('moves dates to follow the new order', async () => {
    vi.mocked(markMovedPlannedWorkouts).mockResolvedValue(['published'])
    const block = (id: string, startDate: string) => ({
      id,
      startDate: new Date(startDate),
      durationWeeks: 2,
      weeks: [{ id: `week-${id}` }]
    })
    const a = block('block-attacker-a', '2026-01-05T00:00:00.000Z')
    const b = block('block-attacker-b', '2026-01-19T00:00:00.000Z')
    const tx = {
      $queryRaw: vi.fn(async () => []),
      $executeRaw: vi.fn(),
      event: { findMany: vi.fn(async () => []) },
      plannedWorkout: {
        findMany: vi.fn(async ({ where }: any) => {
          const weekId = where.trainingWeekId.in[0]
          return [
            { id: `published-${weekId}`, externalId: '101', date: new Date('2026-01-20') },
            { id: `local-${weekId}`, externalId: 'ai_gen_1', date: new Date('2026-01-20') }
          ]
        }),
        updateMany: vi.fn()
      }
    }
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => {
      const result = await fn(tx)
      expect(queueMovedPlannedWorkouts).not.toHaveBeenCalled()
      return result
    })
    // Only the transaction client sees the uncommitted order.
    vi.mocked(trainingBlockRepository.list).mockImplementation((async (
      _planId: string,
      _options: unknown,
      client: unknown
    ) => (client === tx ? [b, a] : [a, b])) as any)

    const handler = await getHandler()
    await handler({
      params: { id: 'plan-attacker' },
      body: {
        blocks: [
          { id: b.id, order: 0 },
          { id: a.id, order: 1 }
        ]
      }
    } as any)

    expect(trainingBlockRepository.update).toHaveBeenCalledWith(
      b.id,
      { startDate: new Date('2026-01-05T00:00:00.000Z') },
      tx
    )
    expect(trainingBlockRepository.update).toHaveBeenCalledWith(
      a.id,
      { startDate: new Date('2026-01-19T00:00:00.000Z') },
      tx
    )
    const shifts = tx.$executeRaw.mock.calls.map(([sql, ...values]) => [
      /"(TrainingWeek|PlannedWorkout)"/.exec(sql.join())![1],
      values[0],
      values.at(-1)
    ])
    expect(shifts).toEqual([
      ['TrainingWeek', -14, b.id],
      ['PlannedWorkout', -14, [`published-week-${b.id}`, `local-week-${b.id}`]],
      ['TrainingWeek', 14, a.id],
      ['PlannedWorkout', 14, [`published-week-${a.id}`, `local-week-${a.id}`]]
    ])

    // Completed and past workouts stay where they are.
    expect(tx.plannedWorkout.findMany.mock.calls[0]![0].where).toEqual({
      trainingWeekId: { in: [`week-${b.id}`] },
      date: { gte: new Date('2026-01-01T00:00:00.000Z') },
      OR: [{ completed: false }, { completed: null }],
      completionStatus: { not: 'COMPLETED' },
      completedWorkouts: { none: { isDuplicate: false } }
    })

    expect(markMovedPlannedWorkouts).toHaveBeenCalledExactlyOnceWith(tx, 'attacker-1', {
      id: {
        in: [b.id, a.id].flatMap((id) => [`published-week-${id}`, `local-week-${id}`])
      }
    })
    expect(queueMovedPlannedWorkouts).toHaveBeenCalledWith('attacker-1', ['published'])
  })

  it.each([
    ['2026-01-14', 409],
    ['2026-01-15', undefined]
  ])('moves a workout on %s two weeks earlier (error: %s)', async (date, statusCode) => {
    const block = (id: string, startDate: string) => ({
      id,
      startDate: new Date(startDate),
      durationWeeks: 2,
      weeks: [{ id: `week-${id}` }]
    })
    const tx = {
      $queryRaw: vi.fn(async () => []),
      $executeRaw: vi.fn(),
      event: { findMany: vi.fn(async () => []) },
      plannedWorkout: {
        findMany: vi.fn(async ({ where }: any) =>
          where.trainingWeekId.in[0] === 'week-block-attacker-b'
            ? [{ id: 'w', externalId: null, date: new Date(date) }]
            : []
        ),
        updateMany: vi.fn()
      }
    }
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => fn(tx))
    vi.mocked(trainingBlockRepository.list).mockResolvedValue([
      block('block-attacker-b', '2026-01-19T00:00:00.000Z'),
      block('block-attacker-a', '2026-01-05T00:00:00.000Z')
    ] as any)

    const handler = await getHandler()
    const result = handler({
      params: { id: 'plan-attacker' },
      body: { blocks: [{ id: 'block-attacker-b', order: 0 }] }
    } as any)

    if (statusCode) await expect(result).rejects.toMatchObject({ statusCode })
    else await expect(result).resolves.toEqual({ success: true })
  })
})
