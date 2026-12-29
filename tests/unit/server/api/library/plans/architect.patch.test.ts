import { sportSettingsRepository } from '../../../../../../server/utils/repositories/sportSettingsRepository'
import { Prisma } from '@prisma/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getServerSession } from '../../../../../../server/utils/session'
import { buildTemplateStructureWriteData } from '../../../../../../server/utils/canonical-planned-workout-write'
import { prisma } from '../../../../../../server/utils/db'
import { planRevision } from '../../../../../../server/utils/plans/plan-revision'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params?.[name])
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message || err.statusMessage)
  ;(error as any).statusCode = err.statusCode
  ;(error as any).data = err.data
  return error
})

vi.mock('../../../../../../server/utils/session', () => ({
  getServerSession: vi.fn()
}))

vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    trainingPlan: {
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn(async (): Promise<any> => ({ blocks: [] })),
      update: vi.fn()
    },
    trainingBlock: {
      update: vi.fn(),
      create: vi.fn(),
      deleteMany: vi.fn()
    },
    trainingWeek: {
      update: vi.fn(),
      create: vi.fn(),
      deleteMany: vi.fn()
    },
    plannedWorkout: {
      update: vi.fn(),
      create: vi.fn(),
      deleteMany: vi.fn(async () => ({ count: 1 })),
      findMany: vi.fn(async ({ where }: any) =>
        (where.id?.in ?? []).map((id: string) => ({
          id,
          externalId: id,
          managedBy: 'COACH_WATTS',
          completedWorkouts: []
        }))
      )
    },
    weeklyTrainingPlan: { updateMany: vi.fn(), findMany: vi.fn(async (): Promise<any> => []) },
    integration: { findFirst: vi.fn(async (): Promise<any> => null) },
    workoutStructureGenerationRun: {
      findFirst: vi.fn(async (): Promise<any> => null),
      findMany: vi.fn(async (): Promise<any> => []),
      updateMany: vi.fn()
    },
    planAdherence: { deleteMany: vi.fn(), findMany: vi.fn(async (): Promise<any> => []) },
    user: { findUnique: vi.fn(async () => ({ timezone: 'UTC' })) },
    event: { findMany: vi.fn(async (): Promise<any> => []) },
    auditLog: { findFirst: vi.fn(), deleteMany: vi.fn(), create: vi.fn() },
    syncQueue: {
      createMany: vi.fn(),
      updateMany: vi.fn(),
      count: vi.fn(async () => 0),
      findMany: vi.fn(async (): Promise<any> => [])
    },
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
    $transaction: vi.fn()
  }
}))

vi.mock('../../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))

vi.mock('../../../../../../shared/structured-workout-contract', () => ({
  adaptStructuredWorkout: vi.fn((structure: any) => structure)
}))

vi.mock('../../../../../../server/utils/canonical-planned-workout-write', () => ({
  buildTemplateStructureWriteData: vi.fn(() => null)
}))

vi.mock('../../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getByUserId: vi.fn().mockResolvedValue([]),
    forActivityType: vi.fn().mockReturnValue({}),
    getForActivityType: vi.fn().mockResolvedValue({})
  }
}))

const refreshFueling = vi.hoisted(() => vi.fn())
vi.mock('../../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: refreshFueling
}))

const restartGeneration = vi.hoisted(() => vi.fn())
vi.mock('../../../../../../server/utils/planned-workout-structure-trigger', async (original) => ({
  ...(await original<
    typeof import('../../../../../../server/utils/planned-workout-structure-trigger')
  >()),
  restartStructureGeneration: restartGeneration
}))

const { markMoved, queueMoved } = vi.hoisted(() => ({ markMoved: vi.fn(), queueMoved: vi.fn() }))
vi.mock('../../../../../../server/utils/planned-workout-service', async (original) => ({
  ...(await original<typeof import('../../../../../../server/utils/planned-workout-service')>()),
  markMovedPlannedWorkouts: markMoved,
  queueMovedPlannedWorkouts: queueMoved
}))
const getHandler = async () => {
  const mod = await import('../../../../../../server/api/library/plans/[id]/architect.patch')
  return mod.default
}

const attackerPlan = {
  id: 'plan-attacker',
  userId: 'attacker-1',
  blocks: [
    {
      id: 'block-attacker',
      weeks: [
        {
          id: 'week-attacker',
          workouts: [{ id: 'workout-attacker' }]
        }
      ]
    }
  ]
}

const baseBlockPayload = {
  name: 'Base',
  type: 'BASE',
  primaryFocus: 'endurance',
  durationWeeks: 1,
  order: 0,
  weeks: [
    {
      weekNumber: 1,
      volumeTargetMinutes: 300,
      tssTarget: 200,
      focus: null,
      workouts: [
        {
          dayIndex: 0,
          weekIndex: 1,
          title: 'Easy',
          description: null,
          type: 'Ride',
          durationSec: 3600,
          tss: 40,
          category: 'endurance',
          structuredWorkout: null
        }
      ]
    }
  ]
}

describe('PATCH /api/library/plans/:id/architect IDOR', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    markMoved.mockResolvedValue([])
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'attacker-1' } } as any)
    vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue(attackerPlan as any)
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => fn(prisma))
  })

  it.each([{}, { focusKey: 'build', focusLabel: 'Build' }])(
    'refreshes dates and changed focus metadata %j with one settings read',
    async (metadata) => {
      const week = baseBlockPayload.weeks[0]!
      const workout = {
        ...week.workouts[0],
        id: 'workout-attacker',
        dayIndex: 3,
        structuredWorkout: { steps: [] }
      }
      vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue({
        ...attackerPlan,
        isTemplate: false,
        startDate: new Date('2026-03-23'),
        blocks: [
          {
            id: 'block-attacker',
            weeks: [
              {
                id: 'week-attacker',
                focus: 'Base',
                workouts: [
                  { id: workout.id, dayIndex: 0 },
                  { id: 'second', dayIndex: 0 }
                ]
              }
            ]
          }
        ]
      } as any)
      await (
        await getHandler()
      )({
        params: { id: attackerPlan.id },
        body: {
          blocks: [
            {
              ...baseBlockPayload,
              id: 'block-attacker',
              weeks: [
                {
                  ...week,
                  id: 'week-attacker',
                  focus: 'Build',
                  ...metadata,
                  workouts: [workout, { ...workout, id: 'second' }]
                }
              ]
            }
          ]
        }
      } as any)
      expect
        .soft(sportSettingsRepository.getByUserId)
        .toHaveBeenCalledExactlyOnceWith(attackerPlan.userId)
      expect.soft(sportSettingsRepository.getForActivityType).not.toHaveBeenCalled()
      expect
        .soft(vi.mocked(prisma.$transaction).mock.calls[0]![1]?.timeout ?? 5000)
        .toBeGreaterThan(5000)
      expect
        .soft(vi.mocked(prisma.plannedWorkout.update).mock.calls[0]![0].data.date)
        .toEqual(new Date('2026-03-26'))
      expect(vi.mocked(prisma.trainingWeek.update).mock.calls[0]![0].data).toMatchObject({
        focusKey: null,
        focusLabel: null,
        ...metadata
      })
    }
  )
  it('marks only real moves before commit and queues published workouts afterwards', async () => {
    const order: string[] = []
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => {
      const result = await fn(prisma)
      order.push('commit')
      return result
    })
    markMoved.mockImplementation(async () => {
      order.push('mark')
      return ['move']
    })
    queueMoved.mockImplementation(async () => {
      order.push('queue')
    })
    const workouts = [
      { id: 'legacy', date: new Date('2026-03-26'), dayIndex: null },
      { id: 'finished', date: new Date('2026-03-23'), dayIndex: 0, completed: true },
      { id: 'checked', date: new Date('2026-03-23'), dayIndex: 0, completionStatus: 'COMPLETED' },
      {
        id: 'linked',
        date: new Date('2026-03-23'),
        dayIndex: 0,
        completedWorkouts: [{ id: 'ride' }]
      },
      { id: 'move', date: new Date('2026-03-23'), dayIndex: null }
    ]
    vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue({
      ...attackerPlan,
      isTemplate: false,
      startDate: new Date('2026-03-23'),
      blocks: [{ id: 'block-attacker', weeks: [{ id: 'week-attacker', workouts }] }]
    } as any)
    const week = baseBlockPayload.weeks[0]!
    const updated = workouts.map(({ id }) => ({ ...week.workouts[0], id, dayIndex: 3 }))
    await (
      await getHandler()
    )({
      params: { id: attackerPlan.id },
      body: {
        blocks: [
          {
            ...baseBlockPayload,
            id: 'block-attacker',
            weeks: [{ ...week, id: 'week-attacker', workouts: updated }]
          }
        ]
      }
    } as any)
    const writes = vi.mocked(prisma.plannedWorkout.update).mock.calls.map(([arg]) => arg)
    const data = (id: string) => writes.find((w) => w.where.id === id)?.data
    expect.soft(data('legacy')?.date).toBeUndefined()
    expect.soft(data('finished')?.date).toBeUndefined()
    expect.soft(data('checked')?.date).toBeUndefined()
    expect.soft(data('linked')?.date).toBeUndefined()
    for (const [query] of vi.mocked(prisma.trainingPlan.findFirst).mock.calls) {
      expect(query?.include).toMatchObject({
        blocks: {
          include: {
            weeks: {
              include: {
                workouts: {
                  include: {
                    completedWorkouts: {
                      where: { isDuplicate: false },
                      select: { id: true },
                      take: 1
                    }
                  }
                }
              }
            }
          }
        }
      })
    }
    expect.soft(data('finished')?.dayIndex).not.toBe(3)
    expect.soft(data('finished')?.title).toBe(week.workouts[0]!.title)
    expect.soft(data('move')?.date).toEqual(new Date('2026-03-26'))
    expect
      .soft(markMoved)
      .toHaveBeenCalledWith(prisma, attackerPlan.userId, { id: { in: ['move'] } })
    expect.soft(queueMoved).toHaveBeenCalledWith(attackerPlan.userId, ['move'])
    expect(order).toEqual(['mark', 'commit', 'queue'])
  })
  it('rejects a foreign block id and never updates it', async () => {
    const handler = await getHandler()

    await expect(
      handler({
        params: { id: 'plan-attacker' },
        body: {
          blocks: [
            {
              ...baseBlockPayload,
              id: 'block-victim'
            }
          ]
        }
      } as any)
    ).rejects.toMatchObject({ statusCode: 404, message: 'Block not found' })

    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(prisma.trainingBlock.update).not.toHaveBeenCalled()
  })

  it('rejects a foreign week id and never updates it', async () => {
    const handler = await getHandler()

    await expect(
      handler({
        params: { id: 'plan-attacker' },
        body: {
          blocks: [
            {
              ...baseBlockPayload,
              id: 'block-attacker',
              weeks: [
                {
                  ...baseBlockPayload.weeks[0],
                  id: 'week-victim'
                }
              ]
            }
          ]
        }
      } as any)
    ).rejects.toMatchObject({ statusCode: 404, message: 'Week not found' })

    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(prisma.trainingWeek.update).not.toHaveBeenCalled()
  })

  it('rejects a foreign workout id and never updates it', async () => {
    const handler = await getHandler()

    await expect(
      handler({
        params: { id: 'plan-attacker' },
        body: {
          blocks: [
            {
              ...baseBlockPayload,
              id: 'block-attacker',
              weeks: [
                {
                  ...baseBlockPayload.weeks[0],
                  id: 'week-attacker',
                  workouts: [
                    {
                      ...baseBlockPayload.weeks[0].workouts[0],
                      id: 'workout-victim'
                    }
                  ]
                }
              ]
            }
          ]
        }
      } as any)
    ).rejects.toMatchObject({ statusCode: 404, message: 'Workout not found' })

    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(prisma.plannedWorkout.update).not.toHaveBeenCalled()
  })

  it('allows nested updates for ids that belong to the ownership-verified plan', async () => {
    const handler = await getHandler()

    const result = await handler({
      params: { id: 'plan-attacker' },
      body: {
        name: 'Updated plan',
        blocks: [
          {
            ...baseBlockPayload,
            id: 'block-attacker',
            name: 'Updated block',
            weeks: [
              {
                ...baseBlockPayload.weeks[0],
                id: 'week-attacker',
                volumeTargetMinutes: 320,
                workouts: [
                  {
                    ...baseBlockPayload.weeks[0].workouts[0],
                    id: 'workout-attacker',
                    title: 'Updated easy'
                  }
                ]
              }
            ]
          }
        ]
      }
    } as any)

    expect(result).toEqual({ success: true, idMap: {}, revision: expect.any(String) })
    expect(prisma.$transaction).toHaveBeenCalled()
    expect(prisma.trainingBlock.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'block-attacker' } })
    )
    expect(prisma.trainingWeek.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'week-attacker' } })
    )
    expect(prisma.plannedWorkout.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'workout-attacker' } })
    )
  })

  it('returns the database IDs of new blocks, weeks and workouts by temp ID', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.trainingBlock.create).mockResolvedValue({ id: 'block-new' } as any)
    vi.mocked(prisma.trainingWeek.create).mockResolvedValue({ id: 'week-new' } as any)
    vi.mocked(prisma.plannedWorkout.create).mockResolvedValue({ id: 'workout-new' } as any)

    const result = await handler({
      params: { id: 'plan-attacker' },
      body: {
        revision: planRevision(attackerPlan as any),
        blocks: [
          {
            ...baseBlockPayload,
            id: 'temp-block-1',
            weeks: [
              {
                ...baseBlockPayload.weeks[0],
                id: 'temp-week-1',
                workouts: [{ ...baseBlockPayload.weeks[0].workouts[0], id: 'temp-workout-1' }]
              }
            ]
          }
        ]
      }
    } as any)

    expect(result).toEqual({
      success: true,
      revision: expect.any(String),
      idMap: {
        'temp-block-1': 'block-new',
        'temp-week-1': 'week-new',
        'temp-workout-1': 'workout-new'
      }
    })
    expect(prisma.plannedWorkout.update).not.toHaveBeenCalled()
  })

  it('writes the recovery mark, distance and intensity of a copied week (CW-1505)', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.trainingWeek.create).mockResolvedValue({ id: 'week-new' } as any)
    vi.mocked(prisma.plannedWorkout.create).mockResolvedValue({ id: 'workout-new' } as any)
    const week = baseBlockPayload.weeks[0]

    await handler({
      params: { id: 'plan-attacker' },
      body: {
        revision: planRevision(attackerPlan as any),
        blocks: [
          {
            ...baseBlockPayload,
            weeks: [
              week,
              {
                ...week,
                id: 'temp-week-1',
                weekNumber: 2,
                isRecovery: true,
                workouts: [
                  {
                    ...week.workouts[0],
                    id: 'temp-workout-1',
                    distanceMeters: 15000,
                    workIntensity: 0.65
                  }
                ]
              }
            ]
          }
        ]
      }
    } as any)

    expect(vi.mocked(prisma.trainingWeek.create).mock.lastCall![0].data).toMatchObject({
      isRecovery: true
    })
    expect(vi.mocked(prisma.plannedWorkout.create).mock.lastCall![0].data).toMatchObject({
      distanceMeters: 15000,
      workIntensity: 0.65
    })
  })
})

describe('PATCH /api/library/plans/:id/architect library session uses', () => {
  const save = async (workouts: any[]) =>
    (await getHandler())({
      params: { id: 'plan-attacker' },
      body: {
        blocks: [
          {
            ...baseBlockPayload,
            id: 'block-attacker',
            weeks: [
              {
                ...baseBlockPayload.weeks[0],
                id: 'week-attacker',
                workouts: workouts.map((workout) => ({
                  ...baseBlockPayload.weeks[0]!.workouts[0],
                  ...workout
                }))
              }
            ]
          }
        ]
      }
    } as any)

  beforeEach(() => {
    vi.clearAllMocks()
    markMoved.mockResolvedValue([])
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'coach-1' } } as any)
    vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue(attackerPlan as any)
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => fn(prisma))
    vi.mocked(prisma.plannedWorkout.create).mockResolvedValue({ id: 'workout-new' } as any)
  })

  it('counts each added session, and not the ones saved before', async () => {
    await save([
      { id: 'workout-attacker', libraryTemplateId: 'saved' },
      { id: 'temp-1', libraryTemplateId: 'added' },
      { id: 'temp-2', libraryTemplateId: 'added' },
      { id: 'temp-3' }
    ])

    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1)
    const [, count, , id] = vi.mocked(prisma.$executeRaw).mock.calls[0]!
    expect([id, count]).toEqual(['added', 2])
  })

  it('counts nothing when the save fails', async () => {
    vi.mocked(prisma.plannedWorkout.create).mockRejectedValue(new Error('database busy'))

    await expect(save([{ id: 'temp-1', libraryTemplateId: 'added' }])).rejects.toThrow()
    expect(prisma.$executeRaw).not.toHaveBeenCalled()
  })
})

describe('PATCH /api/library/plans/:id/architect moves and removals', () => {
  const plan = {
    id: 'plan-1',
    userId: 'coach-1',
    isTemplate: true,
    blocks: [
      {
        id: 'block-1',
        weeks: [
          { id: 'week-1', workouts: [{ id: 'workout-1' }] },
          { id: 'week-2', workouts: [{ id: 'workout-2' }] }
        ]
      },
      { id: 'block-2', weeks: [{ id: 'week-3', workouts: [{ id: 'workout-3' }] }] }
    ]
  }

  const week = (id: string, workoutIds: string[]) => ({
    ...baseBlockPayload.weeks[0],
    id,
    workouts: workoutIds.map((workoutId) => ({
      ...baseBlockPayload.weeks[0]!.workouts[0],
      id: workoutId
    }))
  })
  const block = (id: string, weeks: any[]) => ({ ...baseBlockPayload, id, weeks })
  const save = async (blocks: any[], stored: any = plan, removed: object = {}) =>
    (await getHandler())({
      params: { id: 'plan-1' },
      body: { revision: planRevision(stored), blocks, removedWorkoutIds: [], ...removed }
    } as any)

  const deletedIds = (model: any) =>
    vi.mocked(model.deleteMany).mock.calls.flatMap(([args]: any) => args.where.id.in)
  const lastUpdateOrder = (model: any) =>
    Math.max(...vi.mocked(model.update).mock.invocationCallOrder)
  const deleteOrder = (model: any) => vi.mocked(model.deleteMany).mock.invocationCallOrder[0]!

  beforeEach(() => {
    vi.clearAllMocks()
    markMoved.mockResolvedValue([])
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'coach-1' } } as any)
    vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue(plan as any)
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => fn(prisma))
  })

  it.each([
    [
      'a later week',
      'workout-1',
      'week-2',
      [
        block('block-1', [week('week-1', []), week('week-2', ['workout-2', 'workout-1'])]),
        block('block-2', [week('week-3', ['workout-3'])])
      ]
    ],
    [
      'an earlier week',
      'workout-2',
      'week-1',
      [
        block('block-1', [week('week-1', ['workout-1', 'workout-2']), week('week-2', [])]),
        block('block-2', [week('week-3', ['workout-3'])])
      ]
    ],
    [
      'another block',
      'workout-1',
      'week-3',
      [
        block('block-1', [week('week-1', []), week('week-2', ['workout-2'])]),
        block('block-2', [week('week-3', ['workout-3', 'workout-1'])])
      ]
    ]
  ])('moves a saved workout to %s without deleting it', async (_label, id, weekId, blocks) => {
    await save(blocks)

    expect(prisma.plannedWorkout.update).toHaveBeenCalledWith({
      where: { id },
      data: expect.objectContaining({ trainingWeekId: weekId })
    })
    expect(prisma.plannedWorkout.create).not.toHaveBeenCalled()
    expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
  })

  it('moves a workout out of a removed block before deleting the rest of it', async () => {
    await save([block('block-2', [week('week-3', ['workout-3', 'workout-1'])])])

    expect(prisma.plannedWorkout.update).toHaveBeenCalledWith({
      where: { id: 'workout-1' },
      data: expect.objectContaining({ trainingWeekId: 'week-3' })
    })
    expect(deletedIds(prisma.plannedWorkout)).toEqual(['workout-2'])
    expect(deletedIds(prisma.trainingWeek)).toEqual(['week-1', 'week-2'])
    expect(deletedIds(prisma.trainingBlock)).toEqual(['block-1'])

    expect(deleteOrder(prisma.plannedWorkout)).toBeGreaterThan(
      lastUpdateOrder(prisma.plannedWorkout)
    )
    expect(deleteOrder(prisma.trainingWeek)).toBeGreaterThan(deleteOrder(prisma.plannedWorkout))
    expect(deleteOrder(prisma.trainingBlock)).toBeGreaterThan(deleteOrder(prisma.trainingWeek))
  })

  it('keeps the age of targets that a save leaves as they are (CW-1538)', async () => {
    const updatedAt = new Date('2026-12-01')
    const stored = structuredClone(plan) as any
    const { volumeTargetMinutes, tssTarget } = baseBlockPayload.weeks[0]!
    const [first, second] = stored.blocks.flatMap((b: any) => b.weeks)
    Object.assign(first, { volumeTargetMinutes, tssTarget, updatedAt })
    Object.assign(second, { volumeTargetMinutes, tssTarget: tssTarget + 1, updatedAt })
    vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue(stored)

    await save(
      [
        block('block-1', [week('week-1', ['workout-1']), week('week-2', ['workout-2'])]),
        block('block-2', [week('week-3', ['workout-3'])])
      ],
      stored
    )

    const saved = (id: string) =>
      vi.mocked(prisma.trainingWeek.update).mock.calls.find(([args]) => args.where.id === id)![0]
        .data
    expect(saved('week-1')).toMatchObject({ updatedAt })
    expect(saved('week-2')).not.toHaveProperty('updatedAt')
  })

  it('keeps a week that moved to another block when its old block is removed', async () => {
    await save([block('block-2', [week('week-3', ['workout-3']), week('week-1', ['workout-1'])])])

    expect(prisma.trainingWeek.update).toHaveBeenCalledWith({
      where: { id: 'week-1' },
      data: expect.objectContaining({ blockId: 'block-2' })
    })
    expect(deletedIds(prisma.trainingWeek)).toEqual(['week-2'])
    expect(deleteOrder(prisma.trainingBlock)).toBeGreaterThan(lastUpdateOrder(prisma.trainingWeek))
  })

  it('moves later weeks up into the place of a removed block of an active plan (CW-1627)', async () => {
    const active = structuredClone(plan) as any
    active.isTemplate = false
    active.startDate = new Date('2099-01-05')
    const dates = (start: string, end: string) => ({
      startDate: new Date(start),
      endDate: new Date(end)
    })
    Object.assign(active.blocks[0], { order: 1, startDate: active.startDate })
    Object.assign(active.blocks[1], { order: 2, startDate: new Date('2099-01-19') })
    Object.assign(active.blocks[0].weeks[0], dates('2099-01-05', '2099-01-11'))
    Object.assign(active.blocks[0].weeks[1], dates('2099-01-12', '2099-01-18'))
    Object.assign(active.blocks[1].weeks[0], dates('2099-01-19', '2099-01-25'))
    active.blocks[1].weeks[0].workouts[0].date = new Date('2099-01-19')
    vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue(active)

    await save([block('block-2', [week('week-3', ['workout-3'])])], active, {
      removedGeneratedIds: ['workout-1']
    })

    expect(prisma.plannedWorkout.update).toHaveBeenCalledWith({
      where: { id: 'workout-3' },
      data: expect.objectContaining({ date: new Date('2099-01-05') })
    })
    // Of the removed weeks, only what the athlete was asked about goes.
    expect(prisma.plannedWorkout.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          managedBy: { not: 'USER' },
          AND: expect.arrayContaining([expect.objectContaining({ id: { in: ['workout-1'] } })])
        })
      })
    )
  })

  it('deletes only the removed workout, scoped to this plan', async () => {
    await save([
      block('block-1', [week('week-1', []), week('week-2', ['workout-2'])]),
      block('block-2', [week('week-3', ['workout-3'])])
    ])

    expect(prisma.plannedWorkout.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        userId: 'coach-1',
        id: { in: ['workout-1'] },
        trainingWeek: { block: { trainingPlanId: 'plan-1' } }
      }
    })
    expect(prisma.trainingWeek.deleteMany).not.toHaveBeenCalled()
    expect(prisma.trainingBlock.deleteMany).not.toHaveBeenCalled()
  })

  it('queues the removal of the published event of a removed workout', async () => {
    vi.mocked(prisma.integration.findFirst).mockResolvedValueOnce({ id: 'int-1' } as any)
    vi.mocked(prisma.plannedWorkout.findMany)
      .mockResolvedValueOnce([
        { id: 'workout-1', externalId: '111', managedBy: 'COACH_WATTS', completedWorkouts: [] }
      ] as any)
      .mockResolvedValueOnce([])

    await save([
      block('block-1', [week('week-1', []), week('week-2', ['workout-2'])]),
      block('block-2', [week('week-3', ['workout-3'])])
    ])

    expect(vi.mocked(prisma.syncQueue.createMany).mock.calls[0]![0]!.data).toEqual([
      expect.objectContaining({ operation: 'DELETE', payload: { externalId: '111' } })
    ])
  })

  it('only detaches what is not generated in a removed week of an active plan', async () => {
    vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue({
      ...plan,
      isTemplate: false
    } as any)

    await save([block('block-1', [week('week-1', [])])], plan, {
      removedWorkoutIds: ['workout-1']
    })

    expect(deletedIds(prisma.plannedWorkout)).toEqual(['workout-1'])
    expect(deletedIds(prisma.trainingWeek)).toEqual(['week-2', 'week-3'])
  })

  it('takes a finished session over to the week it was moved to when its old week goes', async () => {
    const finished = structuredClone(plan) as any
    finished.isTemplate = false
    finished.blocks[0].weeks.find((w: any) => w.id === 'week-2').workouts[0].completed = true
    vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue(finished)

    await save([
      block('block-1', [week('week-1', ['workout-1', 'workout-2'])]),
      block('block-2', [week('week-3', ['workout-3'])])
    ])

    const update = vi
      .mocked(prisma.plannedWorkout.update)
      .mock.calls.find(([arg]) => arg.where.id === 'workout-2')![0]
    expect(update.data.trainingWeekId).toBe('week-1')
    expect(update.data).not.toHaveProperty('date')
  })

  it('rejects a workout listed in two weeks before changing anything', async () => {
    await expect(
      save([
        block('block-1', [week('week-1', ['workout-1']), week('week-2', ['workout-1'])]),
        block('block-2', [week('week-3', ['workout-3'])])
      ])
    ).rejects.toMatchObject({ statusCode: 400 })

    expect(prisma.$transaction).not.toHaveBeenCalled()
  })
})

describe('PATCH /api/library/plans/:id/architect clearing structure', () => {
  const plan = {
    id: 'plan-1',
    userId: 'coach-1',
    isTemplate: true,
    blocks: [
      {
        id: 'block-1',
        weeks: [
          {
            id: 'week-1',
            workouts: [{ id: 'workout-1', structuredWorkout: { steps: [{ name: 'Warmup' }] } }]
          }
        ]
      }
    ]
  }

  const save = async (workout: Record<string, unknown>) =>
    (await getHandler())({
      params: { id: 'plan-1' },
      body: {
        revision: planRevision(plan as any),
        blocks: [
          {
            ...baseBlockPayload,
            id: 'block-1',
            weeks: [{ ...baseBlockPayload.weeks[0], id: 'week-1', workouts: [workout] }]
          }
        ]
      }
    } as any)

  const note = {
    ...baseBlockPayload.weeks[0]!.workouts[0],
    id: 'workout-1',
    type: 'Note',
    category: 'Note',
    durationSec: 0,
    tss: 0
  }
  const updatedData = () => vi.mocked(prisma.plannedWorkout.update).mock.calls[0]![0].data

  beforeEach(() => {
    vi.clearAllMocks()
    markMoved.mockResolvedValue([])
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'coach-1' } } as any)
    vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue(plan as any)
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => fn(prisma))
  })

  it('clears the old prescription when a structured workout becomes a note', async () => {
    await save({ ...note, structuredWorkout: null })

    expect(updatedData()).toMatchObject({
      type: 'Note',
      structuredWorkout: Prisma.JsonNull,
      structureHash: null,
      structureRevision: { increment: 1 },
      distanceMeters: null,
      workIntensity: null
    })
  })

  it.each([
    ['update', 'workout-1', 85, 85],
    ['create', 'temp-1', 85, 85],
    ['update', 'workout-1', 0, 60],
    ['create', 'temp-1', null, 60]
  ])(
    'on %s of a structured workout stores TSS for an entered %s %s',
    async (op, id, tss, saved) => {
      vi.mocked(buildTemplateStructureWriteData).mockReturnValue({ data: { tss: 60 } } as any)
      vi.mocked(prisma.plannedWorkout.create).mockResolvedValue({ id: 'workout-new' } as any)

      await save({ ...note, id, type: 'Ride', category: 'Workout', tss, structuredWorkout: {} })

      const write = op === 'update' ? prisma.plannedWorkout.update : prisma.plannedWorkout.create
      const { data } = vi.mocked(write).mock.calls[0]![0]
      expect(data.tss).toBe(saved)
      expect(data.structureRevision).toEqual(op === 'update' ? { increment: 1 } : undefined)
    }
  )

  it('keeps the planned distance and intensity of a copy whose steps give none (CW-1505)', async () => {
    vi.mocked(buildTemplateStructureWriteData).mockReturnValue({
      data: { distanceMeters: null, workIntensity: undefined }
    } as any)
    vi.mocked(prisma.plannedWorkout.create).mockResolvedValue({ id: 'workout-new' } as any)

    await save({
      ...note,
      id: 'temp-1',
      type: 'Run',
      category: 'Workout',
      distanceMeters: 15000,
      workIntensity: 0.65,
      structuredWorkout: { steps: [{ name: 'Easy by heart rate' }] }
    })

    expect(vi.mocked(prisma.plannedWorkout.create).mock.calls[0]![0].data).toMatchObject({
      distanceMeters: 15000,
      workIntensity: 0.65
    })
  })

  it.each([
    ['Run', 'Ride', true],
    ['Run', 'TrailRun', false],
    ['Workout', 'Run', false]
  ])(
    'from %s to %s drops the distance of a stored workout: %s (CW-1505)',
    async (from, type, drops) => {
      const stored = { id: 'workout-1', type: from, distanceMeters: 15000, workIntensity: 0.65 }
      const week = { id: 'week-1', workouts: [stored] }
      vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue({
        ...plan,
        blocks: [{ id: 'block-1', weeks: [week] }]
      } as any)

      await (
        await getHandler()
      )({
        params: { id: 'plan-1' },
        body: {
          blocks: [
            {
              ...baseBlockPayload,
              id: 'block-1',
              weeks: [
                {
                  ...baseBlockPayload.weeks[0],
                  id: 'week-1',
                  workouts: [{ ...note, type, category: 'Workout', structuredWorkout: null }]
                }
              ]
            }
          ]
        }
      } as any)

      const { distanceMeters, workIntensity } = updatedData()
      expect([distanceMeters, workIntensity]).toEqual(drops ? [null, null] : [undefined, undefined])
    }
  )

  it('keeps the saved structure when the request omits it', async () => {
    const { structuredWorkout: _omitted, ...withoutStructure } = note

    await save(withoutStructure)

    expect(updatedData()).not.toHaveProperty('structuredWorkout')
    expect(updatedData()).not.toHaveProperty('structureRevision')
  })
})

describe('PATCH /api/library/plans/:id/architect dates for active plans vs templates', () => {
  afterEach(() => {
    vi.useRealTimers()
  })
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-06-01T12:00:00Z'), toFake: ['Date'] })
    vi.clearAllMocks()
    markMoved.mockResolvedValue([])
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'coach-1' } } as any)
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => fn(prisma))
    vi.mocked(prisma.trainingBlock.create).mockResolvedValue({ id: 'block-new' } as any)
    vi.mocked(prisma.trainingWeek.create).mockResolvedValue({ id: 'week-new' } as any)
    vi.mocked(prisma.plannedWorkout.create).mockResolvedValue({ id: 'workout-new' } as any)
  })

  it('assigns real calendar dates to new blocks, weeks and workouts on active plans', async () => {
    vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue({
      id: 'plan-active',
      userId: 'coach-1',
      isTemplate: false,
      startDate: new Date('2026-06-03T00:00:00.000Z'),
      blocks: []
    } as any)

    const handler = await getHandler()
    await handler({
      params: { id: 'plan-active' },
      body: {
        blocks: [
          {
            ...baseBlockPayload,
            id: 'temp-block-1',
            order: 1,
            weeks: [
              {
                ...baseBlockPayload.weeks[0],
                id: 'temp-week-1',
                weekNumber: 2,
                workouts: [
                  {
                    ...baseBlockPayload.weeks[0]!.workouts[0],
                    id: 'temp-workout-1',
                    dayIndex: 2
                  }
                ]
              }
            ]
          }
        ]
      }
    } as any)

    expect(prisma.trainingBlock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          startDate: new Date('2026-06-03T00:00:00.000Z')
        })
      })
    )
    expect(prisma.trainingWeek.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          startDate: new Date('2026-06-10T00:00:00.000Z'),
          endDate: new Date('2026-06-16T00:00:00.000Z')
        })
      })
    )
    expect(prisma.plannedWorkout.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          date: new Date('2026-06-10T00:00:00.000Z')
        })
      })
    )
  })

  it('keeps 1970 placeholder dates for template plans', async () => {
    vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue({
      id: 'plan-template',
      userId: 'coach-1',
      isTemplate: true,
      startDate: null,
      blocks: []
    } as any)

    const handler = await getHandler()
    await handler({
      params: { id: 'plan-template' },
      body: {
        blocks: [
          {
            ...baseBlockPayload,
            id: 'temp-block-1',
            weeks: [
              {
                ...baseBlockPayload.weeks[0],
                id: 'temp-week-1',
                workouts: [
                  {
                    ...baseBlockPayload.weeks[0]!.workouts[0],
                    id: 'temp-workout-1',
                    dayIndex: 2
                  }
                ]
              }
            ]
          }
        ]
      }
    } as any)

    expect(prisma.trainingBlock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          startDate: new Date(0)
        })
      })
    )
    expect(prisma.plannedWorkout.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          date: new Date(2 * 24 * 60 * 60 * 1000)
        })
      })
    )
  })
})

describe('PATCH /api/library/plans/:id/architect new weeks in an active plan (CW-1425)', () => {
  const day = (key: string) => new Date(`${key}T00:00:00.000Z`)
  const workout = (id: string, date: string, more = {}) => ({
    id,
    date: day(date),
    dayIndex: 0,
    externalId: `event-${id}`,
    category: 'WORKOUT',
    ...more
  })
  const storedWeek = (id: string, start: string, end: string, workouts: any[]) => ({
    id,
    startDate: day(start),
    endDate: day(end),
    workouts
  })
  const sentWorkout = { ...baseBlockPayload.weeks[0]!.workouts[0]!, dayIndex: 0 }
  const sentWeek = (id: string, weekNumber: number, workouts: any[] = []) => ({
    ...baseBlockPayload.weeks[0]!,
    id,
    weekNumber,
    workouts: workouts.map((entry) => ({ ...sentWorkout, ...entry }))
  })
  const copy = (weekNumber: number) =>
    sentWeek('temp-week', weekNumber, [
      { id: 'temp-workout', startTime: '18:00', fuelingStrategy: 'HIGH_CARB' }
    ])
  const save = async (blocks: any[], revision?: string) =>
    (await getHandler())({
      params: { id: 'plan-1' },
      body: { revision, blocks, ...(revision && { removedWorkoutIds: [] }) }
    } as any)
  const written = (model: any, id: string) =>
    model.update.mock.calls.map(([arg]: any) => arg).find((arg: any) => arg.where.id === id)?.data
  let plan: any

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ now: day('2027-01-01'), toFake: ['Date'] })
    markMoved.mockResolvedValue(['w2'])
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'coach-1' } } as any)
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => fn(prisma))
    vi.mocked(prisma.trainingWeek.create).mockResolvedValue({ id: 'week-new' } as any)
    vi.mocked(prisma.plannedWorkout.create).mockResolvedValue({ id: 'workout-new' } as any)
    plan = {
      id: 'plan-1',
      userId: 'coach-1',
      isTemplate: false,
      startDate: day('2027-01-04'),
      targetDate: day('2027-01-24'),
      goal: null,
      blocks: [
        {
          id: 'b1',
          startDate: day('2027-01-04'),
          weeks: [
            storedWeek('week1', '2027-01-04', '2027-01-10', [workout('w1', '2027-01-04')]),
            storedWeek('week2', '2027-01-11', '2027-01-17', [workout('w2', '2027-01-11')])
          ]
        },
        {
          id: 'b2',
          startDate: day('2027-01-18'),
          weeks: [storedWeek('week3', '2027-01-18', '2027-01-24', [workout('w3', '2027-01-18')])]
        }
      ]
    }
    vi.mocked(prisma.trainingPlan.findFirst).mockImplementation((async () => plan) as any)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const withCopyAt = (weekNumber: number) => {
    const weeks = [sentWeek('week1', 1, [{ id: 'w1' }]), sentWeek('week2', 2, [{ id: 'w2' }])]
    weeks.splice(weekNumber - 1, 0, copy(weekNumber))
    return [
      {
        ...baseBlockPayload,
        id: 'b1',
        order: 1,
        durationWeeks: 3,
        weeks: weeks.map((week, index) => ({ ...week, weekNumber: index + 1 }))
      },
      {
        ...baseBlockPayload,
        id: 'b2',
        order: 2,
        weeks: [sentWeek('week3', 1, [{ id: 'w3' }])]
      }
    ]
  }

  it('moves the following weeks, workouts, blocks and the plan end forward', async () => {
    const result = await save(withCopyAt(2))

    expect(vi.mocked(prisma.trainingWeek.create).mock.calls[0]![0].data).toMatchObject({
      startDate: day('2027-01-11'),
      endDate: day('2027-01-17')
    })
    expect(vi.mocked(prisma.plannedWorkout.create).mock.calls[0]![0].data).toMatchObject({
      date: day('2027-01-11'),
      startTime: '18:00',
      fuelingStrategy: 'HIGH_CARB'
    })
    expect(written(prisma.trainingWeek, 'week1').startDate).toBeUndefined()
    expect(written(prisma.trainingWeek, 'week2')).toMatchObject({
      startDate: day('2027-01-18'),
      endDate: day('2027-01-24')
    })
    expect(written(prisma.trainingWeek, 'week3')).toMatchObject({ startDate: day('2027-01-25') })
    expect(written(prisma.trainingBlock, 'b1').startDate).toBeUndefined()
    expect(written(prisma.trainingBlock, 'b2').startDate).toEqual(day('2027-01-25'))
    expect(written(prisma.plannedWorkout, 'w1').date).toBeUndefined()
    expect(written(prisma.plannedWorkout, 'w2').date).toEqual(day('2027-01-18'))
    expect(written(prisma.plannedWorkout, 'w3').date).toEqual(day('2027-01-25'))
    expect(written(prisma.trainingPlan, 'plan-1').targetDate).toEqual(day('2027-01-31'))
    expect(markMoved).toHaveBeenCalledWith(prisma, 'coach-1', { id: { in: ['w2', 'w3'] } })
    expect(queueMoved).toHaveBeenCalledWith('coach-1', ['w2'])
    expect(refreshFueling).toHaveBeenCalledWith(
      'coach-1',
      // First the session of week 1, whose duration the fixture stores nowhere, and the copied one
      ['2027-01-04', '2027-01-11', '2027-01-11', '2027-01-18', '2027-01-18', '2027-01-25'].map(day),
      'PlanArchitect'
    )
    expect(result).not.toHaveProperty('raceBeforeLastWeek')
  })

  it('puts the copy after the weeks that have begun and leaves those alone', async () => {
    vi.setSystemTime(day('2027-01-13'))

    await save(withCopyAt(2))

    expect(written(prisma.trainingWeek, 'week2').startDate).toBeUndefined()
    expect(written(prisma.plannedWorkout, 'w2').date).toBeUndefined()
    expect(vi.mocked(prisma.trainingWeek.create).mock.calls[0]![0].data.startDate).toEqual(
      day('2027-01-18')
    )
    expect(written(prisma.plannedWorkout, 'w3').date).toEqual(day('2027-01-25'))
  })

  it('leaves a race and a completed workout on their day, and tells about the race', async () => {
    plan.targetDate = day('2027-01-23')
    plan.goal = { targetDate: null, eventDate: null, events: [{ date: day('2027-01-23') }] }
    plan.blocks[1].weeks[0].workouts = [
      workout('w3', '2027-01-23', { dayIndex: 5, category: 'RACE_A', managedBy: 'USER' }),
      workout('listed', '2027-01-19', { dayIndex: 1 }),
      workout('done', '2027-01-20', { dayIndex: 2, completed: true })
    ]
    vi.mocked(prisma.event.findMany).mockResolvedValue([{ externalId: 'event-listed' }] as any)
    const blocks = withCopyAt(2)
    blocks[1]!.weeks[0]!.workouts = [
      { ...sentWorkout, id: 'w3', dayIndex: 5 },
      { ...sentWorkout, id: 'listed', dayIndex: 1 },
      { ...sentWorkout, id: 'done', dayIndex: 2 }
    ] as any

    const result = await save(blocks)

    for (const id of ['w3', 'listed', 'done']) {
      expect(written(prisma.plannedWorkout, id).date).toBeUndefined()
    }
    expect(vi.mocked(prisma.$executeRaw).mock.calls[0]).toContainEqual(['w3', 'listed', 'done'])
    expect(written(prisma.trainingPlan, 'plan-1').targetDate).toBeUndefined()
    expect(result).toMatchObject({ raceBeforeLastWeek: '2027-01-23' })
  })

  it('moves a race copied from a template with its week, as on the timeline', async () => {
    plan.blocks[1].weeks[0].workouts = [
      workout('w3', '2027-01-23', { dayIndex: 5, category: 'RACE_A', managedBy: 'COACH_WATTS' })
    ]
    const blocks = withCopyAt(2)
    blocks[1]!.weeks[0]!.workouts = [
      { ...sentWorkout, id: 'w3', dayIndex: 5, category: 'RACE_A' }
    ] as any

    await save(blocks)

    expect(written(prisma.plannedWorkout, 'w3').date).toEqual(day('2027-01-30'))
  })

  describe('from an editor that may be older than the plan (CW-1441)', () => {
    const saveSeen = async (revision?: string) =>
      (await getHandler())({
        params: { id: 'plan-1' },
        body: { revision, blocks: unchanged() }
      } as any)
    const unchanged = () => {
      const blocks = withCopyAt(2)
      blocks[0]!.weeks.splice(1, 1)
      return blocks
    }
    const nothingWritten = () => {
      expect(prisma.trainingPlan.update).not.toHaveBeenCalled()
      expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
    }

    beforeEach(() => {
      vi.mocked(prisma.trainingPlan.findUniqueOrThrow).mockImplementation((async () => plan) as any)
    })

    it('refuses to delete a workout added since, and saves the current plan', async () => {
      const seen = planRevision(plan)
      plan.blocks[0].weeks[0].workouts.push(workout('added', '2027-01-06', { dayIndex: 2 }))

      await expect(saveSeen(seen)).rejects.toMatchObject({
        statusCode: 409,
        message: expect.stringContaining('This plan was changed in the meantime.')
      })
      nothingWritten()

      plan.blocks[0].weeks[0].workouts.pop()
      expect(await saveSeen(seen)).toMatchObject({ success: true, revision: seen })
    })

    it('lets a page without a revision change the plan, but remove nothing from it (CW-1460)', async () => {
      const blocks = unchanged()
      blocks[0]!.weeks[0]!.workouts = []
      const withoutWeek = unchanged()
      withoutWeek[0]!.weeks.pop()

      for (const older of [blocks, withoutWeek]) {
        await expect(save(older)).rejects.toMatchObject({ statusCode: 409 })
      }
      const loaded = unchanged()
      plan.blocks.push({ ...plan.blocks[0], id: 'empty', order: 9, weeks: [] })
      await expect(save(loaded)).rejects.toMatchObject({ statusCode: 409 })
      plan.blocks.pop()
      nothingWritten()

      expect(await saveSeen()).toMatchObject({ success: true })
    })

    it('says so too when a workout of the editor is gone', async () => {
      const seen = planRevision(plan)
      plan.blocks[0].weeks[0].workouts = []

      await expect(saveSeen(seen)).rejects.toMatchObject({ statusCode: 409 })
    })

    it('does not call a race moved that is still in its old week (CW-1446)', async () => {
      plan.blocks[0].weeks[0].workouts = [
        workout('w1', '2027-01-06', { category: 'RACE_A', managedBy: 'USER' })
      ]
      const race = { ...sentWorkout, id: 'w1', dayIndex: 2, category: 'RACE_A' }
      const sent = (raceWeek: number) => {
        const blocks = unchanged()
        blocks[0]!.weeks[0]!.workouts = []
        blocks[0]!.weeks[raceWeek]!.workouts.push(race as any)
        return blocks
      }
      // Another tab saved everything of this request but the move of the race.
      for (const [blockIndex, { weeks, ...fields }] of (sent(0) as any[]).entries()) {
        Object.assign(plan.blocks[blockIndex], fields)
        for (const [weekIndex, { workouts, ...values }] of weeks.entries()) {
          const storedWeek = plan.blocks[blockIndex].weeks[weekIndex]
          Object.assign(storedWeek, values)
          for (const value of workouts) {
            Object.assign(
              storedWeek.workouts.find((entry: any) => entry.id === value.id),
              value
            )
          }
        }
      }
      const saveOlder = async (blocks: any[]) =>
        (await getHandler())({
          params: { id: 'plan-1' },
          body: { revision: 'older', blocks }
        } as any)

      expect(await saveOlder(sent(0))).toMatchObject({ success: true })
      await expect(saveOlder(sent(1))).rejects.toMatchObject({ statusCode: 409 })
      nothingWritten()
    })

    it('checks again once it has the lock', async () => {
      const seen = planRevision(plan)
      vi.mocked(prisma.trainingPlan.findFirst)
        .mockResolvedValueOnce(plan)
        .mockResolvedValueOnce({ ...plan, name: 'Saved a moment ago' })

      await expect(saveSeen(seen)).rejects.toMatchObject({ statusCode: 409 })
      nothingWritten()
    })

    it('takes a synchronized workout for unchanged', async () => {
      const seen = planRevision(plan)
      Object.assign(plan.blocks[0].weeks[0].workouts[0], {
        syncStatus: 'SYNCED',
        externalId: '123',
        updatedAt: new Date()
      })

      expect(planRevision(plan)).toBe(seen)
    })

    it('leaves a workout moved in the calendar on its new day', async () => {
      plan.blocks[0].weeks[1].workouts = [workout('w2', '2027-01-13')]
      const blocks = unchanged()
      blocks[0]!.weeks[1]!.workouts[0]!.dayIndex = 2

      await (
        await getHandler()
      )({
        params: { id: 'plan-1' },
        body: { revision: planRevision(plan), blocks }
      } as any)

      expect(written(prisma.plannedWorkout, 'w2').date).toBeUndefined()
      expect(written(prisma.plannedWorkout, 'w2').dayIndex).toBe(2)
    })

    it.each([
      ['the weekday of its date', 2],
      ['the stored weekday', 0]
    ])('leaves it there too when an older page sends %s', async (_name, dayIndex) => {
      // Moved to the week after its own
      plan.blocks[0].weeks[0].workouts = [workout('w1', '2027-01-13')]
      const blocks = unchanged()
      blocks[0]!.weeks[0]!.workouts[0]!.dayIndex = dayIndex

      await (
        await getHandler()
      )({ params: { id: 'plan-1' }, body: { blocks } } as any)

      expect(written(prisma.plannedWorkout, 'w1').date).toBeUndefined()
    })
  })

  it('makes the same scheduling decisions as filtered counts', async () => {
    const { isCompletedInPlan } =
      await import('../../../../../../server/utils/plans/architect-save')
    for (const copies of [[], [true], [true, false], [false, false]]) {
      const count = copies.filter((duplicate) => !duplicate).length
      expect(isCompletedInPlan({ completedWorkouts: copies.filter((d) => !d).slice(0, 1) })).toBe(
        count > 0
      )
    }
  })

  it('leaves a workout on its day that was completed while the save waited (CW-1446)', async () => {
    const completed = structuredClone(plan)
    completed.blocks[0].weeks[1].workouts[0].completedWorkouts = [{ id: 'ride' }]
    vi.mocked(prisma.trainingPlan.findFirst)
      .mockResolvedValueOnce(plan)
      .mockResolvedValueOnce(completed)

    await save(withCopyAt(2))

    expect(written(prisma.plannedWorkout, 'w2').date).toBeUndefined()
    expect(written(prisma.plannedWorkout, 'w3').date).toEqual(day('2027-01-25'))
  })

  it('keeps the plan end when a new week takes the place of the last one (CW-1446)', async () => {
    const [block] = withCopyAt(3)

    await save([block], planRevision(plan))

    expect(vi.mocked(prisma.trainingWeek.create).mock.calls[0]![0].data.endDate).toEqual(
      day('2027-01-24')
    )
    expect(written(prisma.trainingPlan, 'plan-1').targetDate).toBeUndefined()
  })

  it('moves the plan end back with removed last weeks, but not the day of a race (CW-1562)', async () => {
    const [first] = withCopyAt(3)
    const blocks = [{ ...first, durationWeeks: 2, weeks: first!.weeks.slice(0, 2) }]
    await save(blocks, planRevision(plan))
    expect(written(prisma.trainingPlan, 'plan-1').targetDate).toEqual(day('2027-01-17'))

    vi.mocked(prisma.trainingPlan.update).mockClear()
    plan.goal = { targetDate: day('2027-01-24'), eventDate: null, events: [] }
    await save(blocks, planRevision(plan))
    expect(written(prisma.trainingPlan, 'plan-1').targetDate).toBeUndefined()
  })

  it('keeps all dates when no week was added', async () => {
    // As plans saved before the fix can have it
    plan.blocks[0].weeks[1].startDate = day('2027-01-04')
    const blocks = withCopyAt(2)
    blocks[0]!.weeks.splice(1, 1)

    await save(blocks)

    expect(written(prisma.trainingWeek, 'week2').startDate).toBeUndefined()
    expect(written(prisma.plannedWorkout, 'w2').date).toBeUndefined()
    expect(written(prisma.trainingPlan, 'plan-1').targetDate).toBeUndefined()
  })
})

describe('PATCH /api/library/plans/:id/architect sessions it did or did not change (CW-1446)', () => {
  const structure = { steps: [{ name: 'Warmup', durationSeconds: 3600 }] }
  const stored = {
    id: 'workout-1',
    externalId: '111',
    date: new Date('2027-01-04'),
    title: 'Easy',
    description: null,
    type: 'Ride',
    durationSec: 3600,
    distanceMeters: 30000,
    tss: 40,
    workIntensity: 0.6,
    category: 'endurance',
    syncStatus: 'PENDING',
    structuredWorkout: structure as any
  }
  const sent = {
    ...baseBlockPayload.weeks[0]!.workouts[0]!,
    id: 'workout-1',
    structuredWorkout: structure as any
  }
  const save = async (workout: object, before: object = {}, sendsNullLoads?: boolean) => {
    vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue({
      id: 'plan-1',
      userId: 'coach-1',
      isTemplate: false,
      blocks: [{ id: 'block-1', weeks: [{ id: 'week-1', workouts: [{ ...stored, ...before }] }] }]
    } as any)
    await (
      await getHandler()
    )({
      params: { id: 'plan-1' },
      body: {
        name: 'Renamed',
        sendsNullLoads,
        blocks: [
          {
            ...baseBlockPayload,
            id: 'block-1',
            weeks: [
              { ...baseBlockPayload.weeks[0], id: 'week-1', workouts: [{ ...sent, ...workout }] }
            ]
          }
        ]
      }
    } as any)
    return vi.mocked(prisma.plannedWorkout.update).mock.calls[0]?.[0].data
  }

  beforeEach(() => {
    vi.clearAllMocks()
    markMoved.mockResolvedValue(['workout-1'])
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'coach-1' } } as any)
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => fn(prisma))
    vi.mocked(buildTemplateStructureWriteData).mockImplementation(
      ({ structure }: any) =>
        ({
          data: { structuredWorkout: structure, distanceMeters: 31000, syncStatus: 'LOCAL_ONLY' }
        }) as any
    )
  })
  afterEach(() => {
    vi.mocked(buildTemplateStructureWriteData).mockReset()
  })

  it.each([0, 3])(
    'reopens a skipped session only if its day changes (weekday %i)',
    async (dayIndex) => {
      const data = await save({ dayIndex }, { completionStatus: 'SKIPPED' })

      expect(data.completionStatus).toBe(dayIndex === 0 ? undefined : 'PENDING')
    }
  )

  const unchanged = { dayIndex: 0, weekIndex: 1 }
  const resetQueue = () => vi.mocked(prisma.syncQueue.updateMany).mockResolvedValue({ count: 0 })

  it('writes nothing to a session that only the plan changed around (CW-1627)', async () => {
    await save({}, unchanged)
    expect(prisma.plannedWorkout.update).not.toHaveBeenCalled()

    // The editor fills in a type and a category where there is none, and reads no text as empty.
    await save(
      { type: 'Workout', category: 'Workout', structuredWorkout: null, durationSec: 3600 },
      { ...unchanged, type: null, category: null, description: '', structuredWorkout: null }
    )
    expect(prisma.plannedWorkout.update).not.toHaveBeenCalled()
  })

  it('makes a session that the athlete edited theirs, but not one that a coach edited (CW-1627)', async () => {
    expect(await save({ title: 'Hills' }, unchanged)).toMatchObject({
      managedBy: 'USER',
      modifiedLocally: true
    })

    vi.mocked(prisma.plannedWorkout.update).mockClear()
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: 'coach-1', originalUserId: 'trainer', isCoaching: true }
    } as any)
    expect(await save({ title: 'Hills' }, unchanged)).not.toHaveProperty('managedBy')
  })

  it('only moves a session that was moved, and sends what a skip held back (CW-1627)', async () => {
    resetQueue()
    const data = await save(
      { dayIndex: 3 },
      { ...unchanged, externalId: 'tmpl_1', completionStatus: 'SKIPPED' }
    )

    expect(data).not.toHaveProperty('title')
    expect(data).not.toHaveProperty('managedBy')
    expect(data).not.toHaveProperty('modifiedLocally')
    expect(prisma.syncQueue.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { attempts: 0 } })
    )
  })

  it('forgets the settings of the old sport when the sport changes (CW-1627)', async () => {
    expect(await save({ type: 'Run' }, unchanged)).toMatchObject({
      lastGenerationSettingsSnapshot: Prisma.DbNull,
      createdFromSettingsSnapshot: Prisma.DbNull
    })
  })

  it('leaves the steps, their pending update and the comparison alone when only the plan changed', async () => {
    const data = await save({})

    for (const field of [
      'structuredWorkout',
      'structureRevision',
      'generationRevision',
      'distanceMeters',
      'syncStatus'
    ]) {
      expect(data).not.toHaveProperty(field)
    }
    expect(markMoved).not.toHaveBeenCalled()
    expect(prisma.workoutStructureGenerationRun.updateMany).not.toHaveBeenCalled()
    expect(prisma.planAdherence.deleteMany).not.toHaveBeenCalled()
  })

  it('stops a running generation, renews the update and drops the comparison for new steps', async () => {
    const data = await save({
      durationSec: 5400,
      structuredWorkout: { steps: [{ name: 'Longer', durationSeconds: 5400 }] }
    })

    expect(data).toMatchObject({
      structureRevision: { increment: 1 },
      generationRevision: { increment: 1 }
    })
    expect(data).not.toHaveProperty('syncStatus')
    expect(prisma.workoutStructureGenerationRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'SUPERSEDED' }) })
    )
    expect(markMoved).toHaveBeenCalledWith(prisma, 'coach-1', { id: { in: ['workout-1'] } })
    expect(queueMoved).toHaveBeenCalledWith('coach-1', ['workout-1'])
    expect(prisma.$queryRaw).toHaveBeenCalledWith(
      expect.arrayContaining([expect.stringContaining('DELETE FROM "PlanAdherence"')]),
      ['workout-1']
    )
    expect(restartGeneration).not.toHaveBeenCalled()
  })

  it('discards after the commit only a comparison that it had to skip (CW-1476)', async () => {
    await save({ durationSec: 5400 })
    expect(prisma.planAdherence.deleteMany).not.toHaveBeenCalled()

    vi.mocked(prisma.planAdherence.findMany).mockResolvedValueOnce([{ id: 'locked' }] as any)
    await save({ durationSec: 5400 })
    expect(prisma.planAdherence.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: { in: ['locked'] } }
    })
  })

  it('refreshes the fueling of a day whose session changed, was added or removed (CW-1476)', async () => {
    const refreshed = () => refreshFueling.mock.lastCall![1]
    const day = new Date('2027-01-04')
    await save({ title: 'Renamed' })
    expect(refreshed()).toEqual([])
    await save({ durationSec: 7200 })
    expect(refreshed()).toEqual([day])

    // Another id: the stored session is removed, and a new one takes its day.
    vi.mocked(prisma.plannedWorkout.create).mockResolvedValueOnce({ id: 'new' } as any)
    vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue({
      id: 'plan-1',
      userId: 'coach-1',
      isTemplate: false,
      startDate: day,
      blocks: [{ id: 'block-1', weeks: [{ id: 'week-1', startDate: day, workouts: [stored] }] }]
    } as any)
    const { default: handler } =
      await import('../../../../../../server/api/library/plans/[id]/architect.patch')
    const { planRevision } = await import('../../../../../../server/utils/plans/plan-revision')
    const plan = await prisma.trainingPlan.findFirst()
    await (handler as any)({
      params: { id: 'plan-1' },
      body: {
        removedWorkoutIds: ['workout-1'],
        revision: planRevision(plan as any),
        blocks: [
          {
            ...baseBlockPayload,
            id: 'block-1',
            weeks: [
              {
                ...baseBlockPayload.weeks[0],
                id: 'week-1',
                workouts: [{ ...sent, id: 'temp-1', dayIndex: 2 }]
              }
            ]
          }
        ]
      }
    })
    expect(refreshed()).toEqual([new Date('2027-01-06'), day])
  })

  it('starts the generation of a session without steps again for its new duration', async () => {
    const run = { mode: 'generate', source: 'user', createdAt: new Date(), startedAt: null }
    vi.mocked(prisma.workoutStructureGenerationRun.findFirst).mockResolvedValueOnce(run as any)

    await save(
      { durationSec: 5400, structuredWorkout: null },
      { structuredWorkout: null, structureRevision: 2 }
    )

    expect(restartGeneration).toHaveBeenCalledExactlyOnceWith({
      userId: 'coach-1',
      plannedWorkoutId: 'workout-1',
      structureRevision: 2,
      run,
      keepOverrides: true
    })
  })

  it('sends new steps of a published session, which stays connected (CW-1460)', async () => {
    const data = await save(
      {
        durationSec: 5400,
        structuredWorkout: { steps: [{ name: 'Longer', durationSeconds: 5400 }] }
      },
      { syncStatus: 'SYNCED' }
    )

    expect(data).toMatchObject({ structureRevision: { increment: 1 } })
    expect(data).not.toHaveProperty('syncStatus')
    expect(markMoved).toHaveBeenCalledWith(prisma, 'coach-1', { id: { in: ['workout-1'] } })
    expect(queueMoved).toHaveBeenCalledWith('coach-1', ['workout-1'])
  })

  it('leaves a new length of a session that was never published local (CW-1460)', async () => {
    const data = await save(
      { structuredWorkout: { steps: [{ name: 'Other', durationSeconds: 3600 }] } },
      { syncStatus: 'SYNCED', externalId: 'tmpl_1' }
    )

    expect(data).toMatchObject({ syncStatus: 'LOCAL_ONLY' })
    expect(markMoved).not.toHaveBeenCalled()
  })

  it.each([null, structure])(
    'keeps a session without a load as it is, and tells zero from none (CW-1460)',
    async (structuredWorkout) => {
      vi.mocked(buildTemplateStructureWriteData).mockReturnValue({ data: { tss: 62 } } as any)
      const before = { syncStatus: 'SYNCED', tss: null, structuredWorkout }

      expect(await save({ tss: null, structuredWorkout }, before)).not.toHaveProperty('tss')
      expect(markMoved).not.toHaveBeenCalled()
      if (structuredWorkout) return

      vi.mocked(prisma.plannedWorkout.update).mockClear()
      expect(await save({ tss: 0, structuredWorkout }, before)).toMatchObject({ tss: 0 })
      expect(markMoved).toHaveBeenCalled()
    }
  )

  it('keeps the stored zero load of a session with steps (CW-1461)', async () => {
    vi.mocked(buildTemplateStructureWriteData).mockReturnValue({ data: { tss: 62 } } as any)

    expect(await save({ tss: 0 }, { syncStatus: 'SYNCED', tss: 0 })).not.toHaveProperty('tss')
    expect(markMoved).not.toHaveBeenCalled()
  })

  it('stores a zero entered over the load of a session with steps', async () => {
    vi.mocked(buildTemplateStructureWriteData).mockReturnValue({ data: { tss: 40 } } as any)

    expect(await save({ tss: 0 }, { syncStatus: 'SYNCED', tss: 40 }, true)).toMatchObject({
      tss: 0,
      structuredWorkout: expect.objectContaining({ isLoadHandSet: true })
    })
  })

  it('takes a plan without a description (CW-1460)', async () => {
    vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue({
      id: 'plan-1',
      userId: 'coach-1',
      blocks: []
    } as any)

    await expect(
      (await getHandler())({
        params: { id: 'plan-1' },
        body: { name: 'Base', description: null, blocks: [] }
      } as any)
    ).resolves.toMatchObject({ success: true })
  })

  describe('a repeated save whose first request ended after its commit (CW-1460)', () => {
    const run = { mode: 'generate', source: 'user', createdAt: new Date(), startedAt: null }
    const repeat = async (before: object, latestRun: object | null, dates: object = {}) => {
      const { id: _id, ...week } = { id: '', ...baseBlockPayload.weeks[0]! }
      const workout = { ...stored, dayIndex: 0, ...before }
      vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue({
        id: 'plan-1',
        userId: 'coach-1',
        isTemplate: false,
        blocks: [
          {
            ...baseBlockPayload,
            id: 'block-1',
            weeks: [{ ...week, id: 'week-1', workouts: [workout], ...dates }]
          }
        ]
      } as any)
      vi.mocked(prisma.workoutStructureGenerationRun.findMany).mockResolvedValue(
        latestRun ? [{ plannedWorkoutId: 'workout-1', ...run, ...latestRun }] : ([] as any)
      )
      return (await getHandler())({
        params: { id: 'plan-1' },
        body: {
          revision: 'before the first request',
          blocks: [
            {
              ...baseBlockPayload,
              id: 'block-1',
              weeks: [
                {
                  ...week,
                  id: 'week-1',
                  workouts: [{ ...sent, structuredWorkout: workout.structuredWorkout }]
                }
              ]
            }
          ]
        }
      } as any)
    }

    beforeEach(() => {
      vi.useFakeTimers({ now: new Date('2027-01-02T12:00:00Z'), toFake: ['Date'] })
      vi.mocked(prisma.integration.findFirst).mockResolvedValue({ settings: {} } as any)
    })
    afterEach(() => {
      vi.useRealTimers()
      vi.mocked(prisma.integration.findFirst).mockResolvedValue(null)
      vi.mocked(prisma.workoutStructureGenerationRun.findMany).mockResolvedValue([])
    })

    it('publishes what still waits and refreshes the days ahead, without writing the plan', async () => {
      expect(await repeat({}, null)).toMatchObject({ success: true })

      expect(queueMoved).toHaveBeenCalledExactlyOnceWith('coach-1', ['workout-1'])
      expect(refreshFueling).toHaveBeenCalledExactlyOnceWith(
        'coach-1',
        ['2027-01-02', '2027-01-03', '2027-01-04'].map((key) => new Date(key)),
        'PlanArchitect'
      )
      expect(prisma.plannedWorkout.update).not.toHaveBeenCalled()
    })

    it('refreshes the day behind the last workout that it may have moved from', async () => {
      await repeat({}, null, { endDate: new Date('2027-01-06') })
      const days: Date[] = refreshFueling.mock.lastCall![1]
      expect(days.at(-1)).toEqual(new Date('2027-01-06'))
    })

    it('queues nothing for a session that is published or queued already', async () => {
      await repeat({ syncStatus: 'SYNCED' }, null)
      expect(queueMoved).not.toHaveBeenCalled()

      vi.mocked(prisma.syncQueue.findMany).mockResolvedValueOnce([
        { entityId: 'workout-1', structureRevision: 3 }
      ] as any)
      await repeat({ structureRevision: 3 }, null)
      expect(queueMoved).toHaveBeenCalledExactlyOnceWith('coach-1', [])
    })

    it('starts a stopped generation again, and only once', async () => {
      const requestSnapshot = { restartAfterEdit: { keepOverrides: true } }
      const withoutSteps = { structuredWorkout: null, structureRevision: 2 }
      await repeat(withoutSteps, { status: 'SUPERSEDED', requestSnapshot })
      expect(restartGeneration).toHaveBeenCalledExactlyOnceWith({
        userId: 'coach-1',
        plannedWorkoutId: 'workout-1',
        structureRevision: 2,
        run: expect.objectContaining({ ...run, requestSnapshot }),
        keepOverrides: true
      })

      await repeat(withoutSteps, { status: 'PENDING', requestSnapshot: {} })
      await repeat(withoutSteps, { status: 'SUPERSEDED', requestSnapshot: {} })
      expect(restartGeneration).toHaveBeenCalledOnce()
    })
  })
})
