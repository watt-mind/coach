import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getServerSession } from '../../../../../../server/utils/session'
import { prisma } from '../../../../../../server/utils/db'
import {
  createGarminCourse,
  createGarminWorkout,
  createGarminWorkoutSchedule,
  deleteGarminWorkout
} from '../../../../../../server/utils/garmin-push'

import { plannedWorkoutPublishRepository } from '../../../../../../server/utils/repositories/plannedWorkoutPublishRepository'
import { waitForSharedLock } from '../../../../../../server/utils/shared-lock'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params[name])
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)

vi.mock('../../../../../../server/utils/session', () => ({ getServerSession: vi.fn() }))

vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    integration: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    garminSentWorkout: { findUnique: vi.fn(async () => null), updateMany: vi.fn(), upsert: vi.fn() }
  }
}))

vi.mock('../../../../../../server/utils/garmin-push', async (importOriginal) => ({
  toGarminWorkoutId: (await importOriginal<any>()).toGarminWorkoutId,
  deleteGarminWorkout: vi.fn(),
  deleteGarminWorkoutSchedule: vi.fn(),
  buildGarminCoursePayload: vi.fn(() => ({})),
  createGarminCourse: vi.fn(),
  createGarminWorkout: vi.fn(),
  createGarminWorkoutSchedule: vi.fn(),
  updateGarminWorkout: vi.fn(),
  updateGarminWorkoutSchedule: vi.fn(),
  extractGarminScheduleId: vi.fn(() => 'schedule-1')
}))

vi.mock('../../../../../../server/utils/repositories/plannedWorkoutPublishRepository', () => ({
  plannedWorkoutPublishRepository: { getByProvider: vi.fn(), upsert: vi.fn(async () => ({})) }
}))

vi.mock('../../../../../../server/utils/canonical-workout-serializer', () => ({
  serializeCanonicalForGarmin: vi.fn(() => ({}))
}))

vi.mock('../../../../../../server/utils/shared-lock', () => ({
  waitForSharedLock: vi.fn(async () => vi.fn(async () => {}))
}))

vi.mock('../../../../../../server/utils/planned-workout-publish-guards', () => ({
  appendPublishStalenessWarning: (message: string) => message,
  buildPublishWarnings: () => undefined,
  loadPlannedWorkoutPublishContext: vi.fn(async () => ({
    ok: true,
    context: {
      workout: { id: 'pw-1', title: 'Ride', type: 'Ride', date: new Date('2026-08-01') },
      sportSettings: null,
      settingsStaleness: null
    }
  }))
}))

const fetchMock = vi.fn()

const garminAnswers = (permissions: string[]) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ permissions }), { status: 200 }))

function storedScope(scope: string) {
  const integration = { id: 'int-1', accessToken: 'token', refreshToken: null, scope }
  vi.mocked(prisma.integration.findFirst).mockResolvedValue(integration as any)
  vi.mocked(prisma.integration.update).mockImplementation((async ({ data }: any) => ({
    ...integration,
    ...data
  })) as any)
}

async function publish(destination: 'training' | 'course') {
  const { default: handler } =
    await import('../../../../../../server/api/workouts/planned/[id]/publish-garmin.post')
  return await (handler as any)({ params: { id: 'pw-1' }, body: { destination } })
}

describe.each([
  {
    destination: 'training' as const,
    permission: 'WORKOUT_IMPORT',
    refusal: 'does not let Coach Watts add workouts',
    create: createGarminWorkout
  },
  {
    destination: 'course' as const,
    permission: 'COURSE_IMPORT',
    refusal: 'COURSE_IMPORT permission is required',
    create: createGarminCourse
  }
])('publishing to Garmin $destination', ({ destination, permission, refusal, create }) => {
  beforeEach(() => {
    vi.clearAllMocks()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
    vi.mocked(createGarminWorkout).mockResolvedValue({ workoutId: 1 } as any)
    vi.mocked(createGarminWorkoutSchedule).mockResolvedValue({} as any)
    vi.mocked(createGarminCourse).mockResolvedValue({ courseId: 1 } as any)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('publishes with the stored permission without asking Garmin or writing', async () => {
    storedScope(permission)

    await expect(publish(destination)).resolves.toMatchObject({ success: true })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(prisma.integration.update).not.toHaveBeenCalled()
  })

  it('stores a permission granted since the last sync and publishes', async () => {
    storedScope('HEALTH_EXPORT')
    garminAnswers(['HEALTH_EXPORT', permission])

    await expect(publish(destination)).resolves.toMatchObject({ success: true })
    expect(prisma.integration.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'int-1' },
      data: { scope: `HEALTH_EXPORT ${permission}` }
    })
  })

  it('refuses a revoked connection and leaves the stored explanation alone', async () => {
    storedScope('')
    garminAnswers([])

    await expect(publish(destination)).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining(refusal)
    })
    // No write at all, so errorMessage keeps what the permissions webhook stored.
    expect(prisma.integration.update).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
  })

  it('refuses when the app may write but the athlete does not allow it', async () => {
    storedScope('PARTNER_WRITE')
    garminAnswers(['HEALTH_EXPORT'])

    await expect(publish(destination)).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining(refusal)
    })
    expect(create).not.toHaveBeenCalled()
  })

  it('keeps the stored scope when Garmin cannot be reached', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    storedScope('HEALTH_EXPORT')
    fetchMock.mockRejectedValue(new Error('network down'))

    const refused = expect(publish(destination)).rejects.toMatchObject({ statusCode: 400 })
    await vi.runAllTimersAsync()
    await refused
    expect(prisma.integration.update).not.toHaveBeenCalled()
  })
})

it('replaces the workout of a failed Garmin schedule, which may have reached Garmin', async () => {
  vi.clearAllMocks()
  storedScope('WORKOUT_IMPORT')
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
  let target: any = null
  vi.mocked(plannedWorkoutPublishRepository.getByProvider).mockImplementation(async () => target)
  vi.mocked(plannedWorkoutPublishRepository.upsert).mockImplementation((async (
    _id: string,
    _provider: string,
    data: object
  ) => {
    const defined = Object.entries(data).filter(([, value]) => value !== undefined)
    target = { ...target, ...Object.fromEntries(defined) }
    return target
  }) as any)
  vi.mocked(createGarminWorkout)
    .mockResolvedValueOnce({ workoutId: 41 } as any)
    .mockResolvedValueOnce({ workoutId: 42 } as any)
  vi.mocked(createGarminWorkoutSchedule)
    .mockRejectedValueOnce(new Error('Garmin create schedule failed (503)'))
    .mockResolvedValueOnce({} as any)

  await expect(publish('training')).rejects.toMatchObject({ statusCode: 500 })
  expect(target).toMatchObject({ externalId: '41', status: 'FAILED' })

  await expect(publish('training')).resolves.toMatchObject({ success: true })
  expect(createGarminWorkout).toHaveBeenCalledTimes(2)
  expect(deleteGarminWorkout).toHaveBeenCalledExactlyOnceWith(expect.anything(), '41')
  expect(target).toMatchObject({ externalId: '42', scheduleId: 'schedule-1', status: 'SYNCED' })
})

it('acquires and releases a shared publish lock for Garmin training and surfaces 409 when busy', async () => {
  vi.clearAllMocks()
  storedScope('WORKOUT_IMPORT')
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
  vi.mocked(createGarminWorkout).mockResolvedValue({ workoutId: 99 } as any)
  vi.mocked(createGarminWorkoutSchedule).mockResolvedValue({} as any)
  const release = vi.fn(async () => {})
  vi.mocked(waitForSharedLock).mockResolvedValueOnce(release)

  await expect(publish('training')).resolves.toMatchObject({ success: true })
  expect(waitForSharedLock).toHaveBeenCalledWith(
    'garmin_training-publish:pw-1',
    expect.objectContaining({ waitMs: 20_000 })
  )
  expect(release).toHaveBeenCalledTimes(1)

  vi.mocked(waitForSharedLock).mockImplementationOnce(async (_key, opts) => {
    throw opts.busyError()
  })
  await expect(publish('training')).rejects.toMatchObject({ statusCode: 409 })
})
