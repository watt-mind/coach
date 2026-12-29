import { beforeEach, describe, expect, it, vi } from 'vitest'
import { workoutRepository } from '../../../../server/utils/repositories/workoutRepository'
import { IntervalsService } from '../../../../server/utils/services/intervalsService'
import { pbDetectionService } from '../../../../server/utils/services/pbDetectionService'
import { prisma } from '../../../../server/utils/db'
import { USER_LOCK_TRANSACTION } from '../../../../server/utils/user-lock'
import { processStravaWebhookEvent } from '../../../../server/utils/services/stravaService'
import { WhoopService } from '../../../../server/utils/services/whoopService'

const db = vi.hoisted(() => ({ workouts: [] as any[], plan: {} as any }))

vi.mock('../../../../server/utils/db', () => {
  const matches = (row: any, where: any): boolean =>
    Object.entries(where).every(([key, value]: [string, any]) =>
      key === 'userId_source_externalId'
        ? matches(row, value)
        : value?.in
          ? value.in.includes(row[key])
          : row[key] === value
    )
  const find = async ({ where }: any) => {
    const row = db.workouts.find((w) => matches(w, where))
    return row ? { ...row, duplicates: db.workouts.filter((w) => w.duplicateOf === row.id) } : null
  }
  const client: any = {
    $queryRaw: vi.fn(),
    user: {
      findUnique: vi.fn(async () => ({ personalBestsBackfilledAt: null })),
      update: vi.fn(async () => ({ updatedAt: new Date() }))
    },
    integration: { findFirst: vi.fn(async () => ({ id: 'integration' })) },
    personalBest: { findMany: vi.fn(async () => []) },
    fitFile: { deleteMany: vi.fn() },
    userNotification: { deleteMany: vi.fn() },
    workoutStream: { findMany: vi.fn(async () => []) },
    workoutStreamV2: { findMany: vi.fn(async () => []) },
    workoutExercise: { findMany: vi.fn(async () => []) },
    workout: {
      findFirst: vi.fn(find),
      findUnique: vi.fn(find),
      findMany: vi.fn(async ({ where }) => db.workouts.filter((w) => matches(w, where))),
      count: vi.fn(async ({ where }) => db.workouts.filter((w) => matches(w, where)).length),
      update: vi.fn(async ({ where, data }) =>
        Object.assign(
          db.workouts.find((w) => matches(w, where)),
          data
        )
      ),
      updateMany: vi.fn(),
      delete: vi.fn(async ({ where }) => {
        const row = db.workouts.find((w) => matches(w, where))
        db.workouts = db.workouts.filter((w) => w !== row)
        return row
      }),
      deleteMany: vi.fn(async ({ where }) => {
        db.workouts = db.workouts.filter((w) => !matches(w, where))
      })
    },
    plannedWorkout: {
      findFirst: vi.fn(async () => db.plan),
      update: vi.fn(async ({ data }) => Object.assign(db.plan, data)),
      updateMany: vi.fn(async ({ where, data }) => {
        if (db.plan.completionStatus !== where.completionStatus.not) Object.assign(db.plan, data)
      })
    }
  }
  client.$transaction = vi.fn(async (run: any) => run(client))
  return { prisma: client }
})
vi.mock('../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: vi.fn(async (rows: any[]) => rows)
}))
vi.mock('../../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../../../server/utils/workout-insight-email', () => ({}))
vi.mock('../../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: vi.fn()
}))
vi.mock('../../../../server/utils/task-registry', () => ({ registerTaskHandler: vi.fn() }))
vi.mock('../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../../../server/utils/strava', () => ({
  checkStravaActivity: vi.fn(async () => 'missing')
}))
vi.mock('../../../../server/utils/whoop', () => ({}))
vi.mock('../../../../server/utils/services/wellness-analysis', () => ({}))
vi.mock('../../../../trigger/utils/strava-stream-ingestion', () => ({}))

const activity = (id: string, fields: any = {}) => ({
  id,
  userId: 'user',
  source: 'manual',
  externalId: id,
  date: new Date('2026-03-02'),
  isDuplicate: false,
  duplicateOf: null,
  plannedWorkoutId: 'plan',
  ...fields
})

const paths: [string, () => Promise<unknown>][] = [
  ['manual', () => workoutRepository.delete('w', 'user')],
  [
    'strava',
    () =>
      processStravaWebhookEvent('user', 'activity', {
        object_type: 'activity',
        aspect_type: 'delete',
        object_id: 123
      })
  ],
  ['intervals', () => IntervalsService.deleteActivity('user', '123')],
  ['whoop', () => WhoopService.deleteWorkout('user', '123')]
]

describe.each(paths)('deleting an activity (%s)', (source, remove) => {
  beforeEach(() => {
    db.plan = { completed: true, completionStatus: 'COMPLETED' }
    db.workouts = [activity('w', { source, externalId: '123' })]
  })

  it('waits as long as a plan of the athlete can hold the lock', async () => {
    vi.mocked(prisma.$transaction).mockClear()
    await remove()
    expect(vi.mocked(prisma.$transaction).mock.calls[0]![1]).toEqual(USER_LOCK_TRANSACTION)
  })

  it('puts its planned workout back to pending', async () => {
    await remove()

    expect(db.workouts).toEqual([])
    expect(db.plan).toEqual({ completed: false, completionStatus: 'PENDING' })
  })

  it('keeps the plan completed while another activity is linked to it', async () => {
    db.workouts.push(activity('other'))

    await remove()

    expect(db.workouts.map((w) => w.id)).toEqual(['other'])
    expect(db.plan.completed).toBe(true)
  })
})

it.each(paths)(
  'shows a merged copy in place of the deleted activity and hands it the plan (%s)',
  async (source, remove) => {
    db.plan = { completed: true, completionStatus: 'COMPLETED' }
    db.workouts = [
      activity('w', { source, externalId: '123' }),
      activity('copy', { isDuplicate: true, duplicateOf: 'w', plannedWorkoutId: null })
    ]

    await remove()

    expect(db.workouts).toMatchObject([
      { id: 'copy', isDuplicate: false, duplicateOf: null, plannedWorkoutId: 'plan' }
    ])
    expect(db.plan.completed).toBe(true)
  }
)

it.each(paths)(
  'checks the copy shown in its place for records of its own (%s)',
  async (source, remove) => {
    const detect = vi.spyOn(pbDetectionService, 'detectPBs').mockResolvedValue([])
    db.workouts = [
      activity('w', { source, externalId: '123' }),
      activity('copy', { isDuplicate: true, duplicateOf: 'w' })
    ]

    await remove()

    expect(detect).toHaveBeenCalledExactlyOnceWith('copy')
    detect.mockRestore()
  }
)

it('completes the own plan of the copy shown in place of a deleted activity', async () => {
  db.plan = { completed: false, completionStatus: 'PENDING' }
  db.workouts = [
    activity('w', { plannedWorkoutId: null }),
    activity('copy', { isDuplicate: true, duplicateOf: 'w' })
  ]

  await workoutRepository.delete('w', 'user')

  expect(db.plan).toEqual({ completed: true, completionStatus: 'COMPLETED' })
})
