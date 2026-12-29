import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_INTEGRATION_ERROR } from '../../../../server/utils/intervals-sync'
import { dispatchTask } from '../../../../server/utils/task-dispatcher'
import {
  processQueuedRemovals,
  removeGeneratedPlannedWorkouts
} from '../../../../server/utils/planned-workout-service'

vi.mock('../../../../server/utils/db', () => ({ prisma: {} }))
vi.mock('../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))

const db = {
  workouts: [] as any[],
  queue: [] as any[],
  races: [] as string[],
  settings: {} as any,
  completeLate: ''
}

const matches = (w: any, where: any): boolean =>
  (where.AND ?? []).every((part: any) => matches(w, part)) &&
  !where.externalId?.notIn.includes(w.externalId) &&
  (!where.id || where.id.in.includes(w.id)) &&
  (!where.trainingWeekId || where.trainingWeekId.in.includes(w.trainingWeekId)) &&
  (!where.date || w.date >= where.date.gte) &&
  (!where.managedBy || w.managedBy !== where.managedBy.not) &&
  (!where.OR ||
    ('category' in where.OR[0]
      ? !where.OR[1].category.notIn.includes(w.category) || w.managedBy !== 'USER'
      : 'completed' in where.OR[0]
        ? !w.completed
        : where.OR.some((part: any) => matches(w, part)))) &&
  (!where.trainingWeek || Boolean(w.isOfTemplate)) &&
  (!where.completionStatus || w.completionStatus !== where.completionStatus.not) &&
  (!where.completedWorkouts || w.completedWorkouts.length === 0)

const tx: any = {
  event: { findMany: async () => db.races.map((externalId) => ({ externalId })) },
  integration: { findFirst: async () => db.settings && { settings: db.settings } },
  plannedWorkout: {
    findMany: async ({ where }: any) => db.workouts.filter((w) => matches(w, where)),
    deleteMany: async ({ where }: any) => {
      // An activity can be linked between the read and the delete.
      const late = db.workouts.find((w) => w.id === db.completeLate)
      if (late) late.completed = true
      db.workouts = db.workouts.filter((w) => !matches(w, where))
    }
  },
  syncQueue: { createMany: async ({ data }: any) => db.queue.push(...data) }
}

const workout = (id: string, data: any = {}) => ({
  id,
  externalId: `10${id}`,
  trainingWeekId: 'week-1',
  managedBy: 'COACH_WATTS',
  completed: false,
  completionStatus: 'PENDING',
  completedWorkouts: [],
  publishTargets: [],
  ...data
})
const remove = () => removeGeneratedPlannedWorkouts(tx, 'user-1', ['week-1'])
const keptIds = () => db.workouts.map((w) => w.id)

describe('removeGeneratedPlannedWorkouts', () => {
  beforeEach(() => {
    vi.mocked(dispatchTask).mockReset()
    Object.assign(db, { workouts: [], queue: [], races: [], settings: {}, completeLate: '' })
  })

  it('keeps completed workouts and those of the athlete, without touching their events', async () => {
    db.workouts = [
      workout('1'),
      workout('2', { completed: true }),
      workout('3', { completionStatus: 'COMPLETED' }),
      workout('4', { completedWorkouts: [{ id: 'activity' }] }),
      workout('5', { managedBy: 'USER' }),
      workout('6', { trainingWeekId: 'week-2' })
    ]

    expect(await remove()).toBe(1)

    expect(keptIds()).toEqual(['2', '3', '4', '5', '6'])
    expect(db.queue).toEqual([
      expect.objectContaining({
        userId: 'user-1',
        entityType: 'planned_workout',
        entityId: '1',
        operation: 'DELETE',
        payload: { externalId: '101' }
      })
    ])
  })

  it('keeps races with an event, but not one copied from a template (CW-1476)', async () => {
    db.races = ['102', '104']
    db.workouts = [
      workout('1'),
      workout('2'),
      workout('3', { externalId: 'plan_abc', category: 'RACE_A' }),
      workout('4', { category: 'RACE_A' })
    ]

    await remove()

    expect(keptIds()).toEqual(['2', '4'])
    expect(db.queue.map((item) => item.entityId)).toEqual(['1'])
  })

  it('deletes the races of a template, which would otherwise appear on the calendar', async () => {
    db.workouts = [workout('1', { category: 'RACE_A', isOfTemplate: true })]

    await remove()

    expect(keptIds()).toEqual([])
  })

  it('leaves workouts before the given day', async () => {
    const day = (value: string) => new Date(`${value}T00:00:00Z`)
    db.workouts = [
      workout('1', { date: day('2026-01-04') }),
      workout('2', { date: day('2026-01-05') })
    ]

    await removeGeneratedPlannedWorkouts(tx, 'user-1', ['week-1'], day('2026-01-05'))

    expect(keptIds()).toEqual(['1'])
    expect(db.queue.map((item) => item.entityId)).toEqual(['2'])
  })

  it('queues an event that only the publish target knows, and nothing for local workouts', async () => {
    db.workouts = [
      workout('1', { externalId: 'ai-1', publishTargets: [{ externalId: '900' }] }),
      workout('2', { externalId: 'ai-2' })
    ]

    expect(await remove()).toBe(1)
    expect(db.queue.map((item) => item.payload)).toEqual([{ externalId: '900' }])
  })

  it('keeps the event of a workout that is completed during the removal', async () => {
    db.workouts = [workout('1'), workout('2')]
    db.completeLate = '2'

    expect(await remove()).toBe(1)
    expect(keptIds()).toEqual(['2'])
    expect(db.queue.map((item) => item.entityId)).toEqual(['1'])
  })

  it('keeps the removals for the next connection', async () => {
    Object.assign(db, { settings: null, workouts: [workout('1')] })

    expect(await remove()).toBe(1)
    expect(keptIds()).toEqual([])
    expect(db.queue).toMatchObject([
      { operation: 'DELETE', payload: { externalId: '101' }, error: NO_INTEGRATION_ERROR }
    ])
  })

  it('removes published events also when planned workouts are not synchronized', async () => {
    Object.assign(db, { settings: { importPlannedWorkouts: false }, workouts: [workout('1')] })

    expect(await remove()).toBe(1)
    expect(db.queue.map((item) => item.payload)).toEqual([{ externalId: '101' }])
  })

  it('starts the queue only when there are removals, and never throws', async () => {
    await processQueuedRemovals(0)
    expect(dispatchTask).not.toHaveBeenCalled()

    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(dispatchTask).mockRejectedValueOnce(new Error('offline'))
    await processQueuedRemovals(1)
    expect(dispatchTask).toHaveBeenCalledExactlyOnceWith('process-sync-queue', {})
    logged.mockRestore()
  })
})
