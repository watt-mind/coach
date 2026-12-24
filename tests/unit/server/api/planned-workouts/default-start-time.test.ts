import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  defaultStartTime: '06:00' as string | null,
  createWorkout: vi.fn(),
  createIntervals: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: async () => ({ defaultWorkoutStartTime: h.defaultStartTime }) },
    integration: { findFirst: async () => ({ id: 'integration-1', settings: {} }) },
    plannedWorkout: { create: h.createWorkout }
  }
}))
vi.mock('../../../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../../../../server/utils/intervals', () => ({
  createIntervalsPlannedWorkout: h.createIntervals
}))
vi.mock('../../../../../server/utils/intervals-sync', () => ({
  syncPlannedWorkoutToIntervals: vi.fn()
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
    h.createWorkout.mockImplementation(async ({ data }: any) => ({ id: 'new', ...data }))
    h.createIntervals.mockResolvedValue({ id: 123 })
  })

  it.each([
    ['no time', {}, '06:00'],
    ['an empty time', { startTime: '' }, '06:00'],
    ['an explicit time', { startTime: '17:30' }, '17:30'],
    ['a rest day', { type: 'Rest' }, null]
  ])('saves and publishes %s', async (_name, body, startTime) => {
    await expect(create(body)).resolves.toMatchObject({ workout: { startTime } })
    expect(h.createIntervals.mock.calls[0]![1]).toMatchObject({ startTime })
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
