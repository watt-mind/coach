import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  defaultStartTime: '06:00' as string | null,
  booked: [] as object[],
  day: null as object | null,
  createWorkout: vi.fn(),
  updateWorkout: vi.fn(),
  sync: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => {
  const prisma: any = {
    $queryRaw: vi.fn(),
    $transaction: async (run: any) => run(prisma),
    trainingAvailability: { findFirst: async () => h.day },
    user: { findUnique: async () => ({ defaultWorkoutStartTime: h.defaultStartTime }) },
    integration: { findFirst: async () => ({ id: 'integration-1', settings: {} }) },
    plannedWorkout: {
      findMany: async () => h.booked,
      create: h.createWorkout,
      update: h.updateWorkout
    }
  }
  return { prisma }
})
vi.mock('../../../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../../../../server/utils/intervals', () => ({
  isIntervalsEventId: vi.fn()
}))
vi.mock('../../../../../server/utils/intervals-sync', () => ({
  syncPlannedWorkoutToIntervals: h.sync
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({ metabolicService: {} }))
vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn(async () => false)
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {}
}))
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

const { createPlannedWorkoutForUser } =
  await import('../../../../../server/utils/planned-workout-service')
const { profileUpdateSchema } = await import('../../../../../server/utils/schemas/profile')

const create = (body: object = {}) =>
  createPlannedWorkoutForUser('user-1', { date: '2027-01-04', title: 'Ride', ...body })

describe('default workout start time (CW-596)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.defaultStartTime = '06:00'
    let saved: object
    h.createWorkout.mockImplementation(async ({ data }: any) => (saved = { id: 'new', ...data }))
    h.updateWorkout.mockImplementation(async ({ data }: any) => ({ ...saved, ...data }))
    h.sync.mockResolvedValue({ success: true, synced: true, result: { id: 123 } })
  })

  it.each([
    ['no time', {}, '06:00'],
    ['an empty time', { startTime: '' }, '06:00'],
    ['an explicit time', { startTime: '17:30' }, '17:30'],
    ['a rest day', { type: 'Rest' }, null]
  ])('saves and publishes %s', async (_name, body, startTime) => {
    await expect(create(body)).resolves.toMatchObject({ workout: { startTime } })
    expect(h.sync.mock.calls[0]![1]).toMatchObject({ startTime })
  })

  it('goes around what is on the calendar, unless the time is explicit', async () => {
    h.booked = [{ date: new Date('2027-01-04'), startTime: '06:00', durationSec: 3600 }]
    try {
      await expect(create({ durationSec: 2700 })).resolves.toMatchObject({
        workout: { startTime: '07:00' }
      })
      await expect(create({ startTime: '06:15' })).resolves.toMatchObject({
        workout: { startTime: '06:15' }
      })
    } finally {
      h.booked = []
    }
  })

  it('leaves the time of a race as it was', async () => {
    h.booked = [{ date: new Date('2027-01-04'), startTime: '06:00', durationSec: 3600 }]
    try {
      await expect(create({ category: 'RACE_A' })).resolves.toMatchObject({
        workout: { startTime: '06:00' }
      })
    } finally {
      h.booked = []
    }
  })

  it('takes no slot without a default', async () => {
    h.defaultStartTime = null
    h.day = { dayOfWeek: 1, slots: [{ startTime: '17:00', duration: 120 }] }
    try {
      await expect(create()).resolves.toMatchObject({ workout: { startTime: null } })
    } finally {
      h.day = null
    }
  })

  it('leaves the time open without a default', async () => {
    h.defaultStartTime = null
    await expect(create()).resolves.toMatchObject({ workout: { startTime: null } })
  })

  it.each([
    ['05:45', '05:45'],
    ['', null],
    [null, null]
  ])('accepts %s as the setting', (value, saved) => {
    expect(profileUpdateSchema.parse({ defaultWorkoutStartTime: value })).toEqual({
      defaultWorkoutStartTime: saved
    })
  })

  it.each(['24:00', '6:00', '06:00:00', 'morning'])('refuses %s as the setting', (value) => {
    expect(profileUpdateSchema.safeParse({ defaultWorkoutStartTime: value }).success).toBe(false)
  })
})
