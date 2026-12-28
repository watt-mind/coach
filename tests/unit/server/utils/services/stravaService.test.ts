import { beforeEach, describe, expect, it, vi } from 'vitest'
import { recalculateStressAfterDate } from '../../../../../server/utils/calculate-workout-stress'
import { refreshCompletedDays } from '../../../../../server/utils/nutrition/refresh-stored-fueling'
import { dispatchTask } from '../../../../../server/utils/task-dispatcher'
import {
  processStravaWebhookEvent,
  runIngestStrava
} from '../../../../../server/utils/services/stravaService'

const state = vi.hoisted(() => ({
  rows: [] as any[],
  failAt: '',
  streams: new Set<string>(),
  inTransaction: false
}))
const strava = vi.hoisted(() => ({
  checkStravaActivity: vi.fn(),
  checkStravaAuthorization: vi.fn(),
  fetchStravaActivities: vi.fn(),
  fetchStravaActivityDetails: vi.fn(),
  normalizeStravaActivity: vi.fn((activity: any, userId: string) => ({
    userId,
    externalId: String(activity.id),
    source: 'strava',
    title: activity.name,
    type: activity.sport_type || activity.type || 'Other',
    date: new Date(activity.start_date),
    durationSec: activity.moving_time,
    distanceMeters: activity.distance || null,
    elevationGain: activity.total_elevation_gain ? Math.round(activity.total_elevation_gain) : null,
    elapsedTimeSec: activity.elapsed_time || null,
    commute: Boolean(activity.commute),
    isPrivate: Boolean(activity.private),
    gearId: activity.gear_id || null
  })),
  normalizeStravaSportType: vi.fn(
    (sportType?: string, type?: string) => sportType || type || 'Other'
  )
}))
const workoutRepoMock = vi.hoisted(() => ({
  getByExternalId: vi.fn(),
  getForUser: vi.fn(),
  upsert: vi.fn()
}))
const integrationFindUnique = vi.hoisted(() => vi.fn())
const updateIntegration = vi.hoisted(() => vi.fn())
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    workout: {
      findMany: vi.fn(async () => []),
      findUnique: vi.fn(async ({ where: { userId_source_externalId: key } }: any) =>
        state.rows.find(
          (r) =>
            r.userId === key.userId && r.source === key.source && r.externalId === key.externalId
        )
      )
    },
    integration: {
      findUnique: integrationFindUnique,
      findFirst: vi.fn(async () => ({ id: 'integration', userId: 'user' })),
      update: updateIntegration
    },
    $transaction: vi.fn(async (callback: any) => {
      state.inTransaction = true
      const rows = structuredClone(state.rows)
      const matches = (row: any, where: any): boolean =>
        Object.entries(where).every(([key, value]: [string, any]) =>
          key === 'userId_source_externalId'
            ? matches(row, value)
            : value && typeof value === 'object' && 'in' in value
              ? value.in.includes(row[key])
              : row[key] === value
        )
      const tx = {
        workoutStream: { findMany: vi.fn(async () => []) },
        workoutStreamV2: { findMany: vi.fn(async () => []) },
        workoutExercise: { findMany: vi.fn(async () => []) },
        $queryRaw: vi.fn(async () => []),
        personalBest: { findMany: vi.fn(async () => []) },
        user: {
          findUnique: vi.fn(async () => ({ personalBestsBackfilledAt: null })),
          update: vi.fn(async () => ({ updatedAt: new Date() }))
        },
        workout: {
          findUnique: vi.fn(async ({ where }: any) => rows.find((r) => matches(r, where))),
          findFirst: vi.fn(async ({ where }: any) => rows.find((r) => matches(r, where))),
          findMany: vi.fn(async ({ where }: any) => rows.filter((r) => matches(r, where))),
          update: vi.fn(async ({ where, data }: any) => {
            if (state.failAt === 'promotion') throw new Error('injected failure')
            Object.assign(
              rows.find((r) => matches(r, where)),
              data
            )
          }),
          updateMany: vi.fn(async ({ where, data }: any) => {
            if (state.failAt === 'siblings') throw new Error('injected failure')
            rows.filter((r) => matches(r, where)).forEach((r) => Object.assign(r, data))
          }),
          delete: vi.fn(async ({ where }: any) => {
            if (state.failAt === 'delete') throw new Error('injected failure')
            const index = rows.findIndex((r) => matches(r, where))
            if (index === -1) throw new Error('missing row')
            const [deleted] = rows.splice(index, 1)
            rows.filter((r) => r.duplicateOf === deleted.id).forEach((r) => (r.duplicateOf = null))
            return deleted
          })
        }
      }
      const result = await callback(tx).finally(() => (state.inTransaction = false))
      state.rows = rows
      return result
    })
  }
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: vi.fn(async (rows: any[]) =>
    rows.map((r) => ({ ...r, streams: state.streams.has(r.id) ? { time: [0, 1] } : null }))
  )
}))
vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', async (original) => ({
  ...(await original<
    typeof import('../../../../../server/utils/nutrition/refresh-stored-fueling')
  >()),
  refreshCompletedDays: vi.fn()
}))
vi.mock('../../../../../server/utils/task-registry', () => ({ registerTaskHandler: vi.fn() }))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../../../../server/utils/strava', () => strava)
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: workoutRepoMock
}))
vi.mock('../../../../../server/utils/planned-workout-linking', () => ({
  completeLinkedPlan: vi.fn(),
  linkWorkoutToMatchingPlannedWorkout: vi.fn(),
  resetPlanWithoutActivities: vi.fn()
}))
vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  calculateWorkoutStress: vi.fn(),
  recalculateStressAfterDate: vi.fn()
}))
vi.mock('../../../../../trigger/utils/strava-stream-ingestion', () => ({
  ingestStravaStreamsForWorkout: vi.fn()
}))

const copy = (id: string, fields: Record<string, any> = {}) => ({
  id,
  userId: 'user',
  source: 'garmin',
  externalId: id,
  type: 'Ride',
  isDuplicate: true,
  duplicateOf: 'primary',
  plannedWorkoutId: null,
  exercises: [],
  ...fields
})
const remove = () =>
  processStravaWebhookEvent('user', 'activity', {
    object_type: 'activity',
    aspect_type: 'delete',
    object_id: 123
  })
const row = (id: string) => state.rows.find((r) => r.id === id)

beforeEach(() => {
  strava.checkStravaActivity.mockReset().mockResolvedValue('missing')
  strava.checkStravaAuthorization.mockReset().mockResolvedValue('unauthorized')
  updateIntegration.mockReset()
})

describe('Strava activity deletion duplicate promotion', () => {
  beforeEach(() => {
    state.rows = [
      copy('primary', {
        source: 'strava',
        externalId: '123',
        isDuplicate: false,
        duplicateOf: null,
        plannedWorkoutId: 'plan'
      })
    ]
    state.failAt = ''
    state.streams.clear()
  })

  it('promotes a lone survivor into normal visible queries and transfers the planned link', async () => {
    state.rows.push(copy('survivor'))
    await remove()
    expect(state.rows.filter((r) => r.isDuplicate === false).map((r) => r.id)).toEqual(['survivor'])
    expect(row('survivor')).toMatchObject({ duplicateOf: null, plannedWorkoutId: 'plan' })
  })

  it.each([null, 'plan'])(
    'keeps a manual link when the promoted copy had plan %s',
    async (prior) => {
      row('primary').manuallyEditedFields = ['plannedWorkoutId', 'description']
      state.rows.push(
        copy('survivor', { plannedWorkoutId: prior, manuallyEditedFields: ['title'] })
      )
      await remove()
      expect(row('survivor')).toMatchObject({
        plannedWorkoutId: 'plan',
        manuallyEditedFields: ['title', 'plannedWorkoutId']
      })
    }
  )

  it('uses hydrated stream completeness to choose the best survivor and relinks siblings', async () => {
    state.rows.push(copy('metrics', { averageWatts: 200 }), copy('stream'), copy('sibling'))
    state.streams.add('stream')
    await remove()
    expect(row('stream')).toMatchObject({ isDuplicate: false, duplicateOf: null })
    for (const id of ['metrics', 'sibling']) {
      expect(row(id)).toMatchObject({ isDuplicate: true, duplicateOf: 'stream' })
    }
  })

  it('includes structured exercises in the existing ranking', async () => {
    state.rows.push(copy('plain'), copy('strength', { exercises: [{ id: 'exercise' }] }))
    await remove()
    expect(row('strength').isDuplicate).toBe(false)
  })

  it('promotes the visible manual choice ahead of an old link on the hidden copy', async () => {
    row('primary').manuallyEditedFields = ['plannedWorkoutId', 'description']
    state.rows.push(copy('survivor', { plannedWorkoutId: 'old', manuallyEditedFields: ['title'] }))
    await remove()
    expect(row('survivor')).toMatchObject({
      plannedWorkoutId: 'plan',
      manuallyEditedFields: ['title', 'plannedWorkoutId']
    })
  })

  it('preserves an existing survivor planned link', async () => {
    state.rows.push(copy('survivor', { plannedWorkoutId: 'existing-plan' }))
    await remove()
    expect(row('survivor').plannedWorkoutId).toBe('existing-plan')
  })

  it('recalculates training load from the earliest changed day, only for a counted copy', async () => {
    vi.mocked(recalculateStressAfterDate).mockReset().mockRejectedValue(new Error('timeout'))
    const [earlier, later] = [new Date('2026-03-01'), new Date('2026-03-02')]
    row('primary').date = later
    state.rows.push(copy('survivor', { date: earlier }))
    const saved = structuredClone(state.rows)

    expect(await remove()).toMatchObject({ handled: true })
    expect(vi.mocked(recalculateStressAfterDate).mock.calls).toEqual([['user', earlier]])

    state.rows = saved
    Object.assign(row('primary'), { isDuplicate: true, duplicateOf: 'canonical' })
    state.rows.push(copy('canonical', { isDuplicate: false, duplicateOf: null }))
    await remove()
    expect(recalculateStressAfterDate).toHaveBeenCalledTimes(1)
    expect(row('survivor')).toMatchObject({ isDuplicate: true, duplicateOf: 'canonical' })
  })

  it('refreshes the fueling of the deleted day and of the copy that shows again (CW-1505)', async () => {
    vi.mocked(refreshCompletedDays).mockClear()
    const [day, copyDay] = [new Date('2026-03-02'), new Date('2026-03-01')]
    row('primary').date = day
    state.rows.push(copy('survivor', { date: copyDay }))
    await remove()
    expect(refreshCompletedDays).toHaveBeenCalledExactlyOnceWith(
      'user',
      [day, copyDay],
      'StravaWebhook'
    )
    await remove()
    expect(refreshCompletedDays).toHaveBeenCalledTimes(1)
  })

  it('deletes a sole copy and handles missing/replayed events', async () => {
    await remove()
    expect(state.rows).toEqual([])
    expect(await remove()).toMatchObject({ handled: true, message: 'Workout 123 not found in DB' })
  })

  it('deletes a noncanonical copy without changing its primary', async () => {
    Object.assign(row('primary'), { isDuplicate: true, duplicateOf: 'canonical' })
    state.rows.push(copy('canonical', { isDuplicate: false, duplicateOf: null }))
    const canonical = structuredClone(row('canonical'))
    await remove()
    expect(state.rows).toEqual([canonical])
  })

  it('isolates the deletion by user and source and survivor selection by user/group', async () => {
    state.rows.push(
      copy('other-user', { userId: 'other', source: 'strava', externalId: '123' }),
      copy('other-source', { externalId: '123', duplicateOf: null }),
      copy('other-group', { duplicateOf: 'elsewhere' }),
      copy('survivor')
    )
    const untouched = structuredClone(state.rows.slice(1, 4))
    await remove()
    expect(state.rows.filter((r) => r.id !== 'survivor')).toEqual(
      untouched.map((r) => (r.id === 'other-user' ? { ...r, duplicateOf: null } : r))
    )
    expect(row('survivor').isDuplicate).toBe(false)
  })

  it('does not delete a matching external ID belonging only to another user or source', async () => {
    state.rows = [
      copy('foreign', { userId: 'other', source: 'strava', externalId: '123' }),
      copy('provider', { externalId: '123' })
    ]
    const before = structuredClone(state.rows)
    await remove()
    expect(state.rows).toEqual(before)
  })

  it.each(['promotion', 'siblings', 'delete'])(
    'rolls back the whole group when %s fails',
    async (stage) => {
      state.rows.push(copy('survivor'), copy('sibling'))
      const before = structuredClone(state.rows)
      state.failAt = stage
      await expect(remove()).rejects.toThrow('injected failure')
      expect(state.rows).toEqual(before)
    }
  )
})

describe('Strava event confirmation', () => {
  const deauthorize = () =>
    processStravaWebhookEvent('user', 'athlete:update', {
      object_type: 'athlete',
      aspect_type: 'update',
      object_id: 7,
      updates: { authorized: 'false' }
    })

  beforeEach(() => {
    state.failAt = ''
    state.rows = [
      copy('primary', {
        source: 'strava',
        externalId: '123',
        isDuplicate: false,
        duplicateOf: null
      })
    ]
  })

  it('keeps a workout whose activity Strava still returns', async () => {
    strava.checkStravaActivity.mockResolvedValue('found')
    expect(await remove()).toEqual({
      handled: true,
      message: 'Ignored delete: Strava still has activity 123'
    })
    expect(row('primary')).toBeDefined()
  })

  it.each(['missing', 'unauthorized'])('deletes when the activity is %s', async (answer) => {
    strava.checkStravaActivity.mockImplementation(async () => {
      expect(state.inTransaction).toBe(false)
      return answer
    })
    await remove()
    expect(state.rows).toEqual([])
    expect(strava.checkStravaActivity).toHaveBeenCalledTimes(1)
  })

  it('does not ask Strava about a workout we do not have', async () => {
    state.rows = []
    await remove()
    expect(strava.checkStravaActivity).not.toHaveBeenCalled()
  })

  it('ignores a deauthorization while the authorization works', async () => {
    strava.checkStravaAuthorization.mockResolvedValue('found')
    expect(await deauthorize()).toMatchObject({
      handled: true,
      message: expect.stringContaining('Ignored deauthorization')
    })
    expect(updateIntegration).not.toHaveBeenCalled()
  })

  it('marks the connection as revoked when Strava rejects the authorization', async () => {
    await deauthorize()
    expect(updateIntegration).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'integration' },
      data: { syncStatus: 'FAILED', errorMessage: 'User revoked authorization on Strava' }
    })
  })

  it('changes nothing and fails the job when Strava gives no clear answer', async () => {
    strava.checkStravaActivity.mockRejectedValue(new Error('Status 503'))
    strava.checkStravaAuthorization.mockRejectedValue(new Error('Status 503'))
    await expect(remove()).rejects.toThrow('503')
    await expect(deauthorize()).rejects.toThrow('503')
    strava.checkStravaAuthorization.mockResolvedValue('missing')
    await expect(deauthorize()).rejects.toThrow('could not confirm')
    expect(row('primary')).toBeDefined()
    expect(updateIntegration).not.toHaveBeenCalled()
  })
})

describe('Strava webhook activity debounce', () => {
  beforeEach(() => {
    vi.mocked(dispatchTask).mockReset()
  })

  it.each([
    ['create', false],
    ['update', true]
  ])('debounces %s activity ingestion by user and activity id', async (aspectType, isUpdate) => {
    const result = await processStravaWebhookEvent('user-1', 'activity', {
      object_type: 'activity',
      aspect_type: aspectType,
      object_id: 987654
    })

    expect(result).toEqual({
      handled: true,
      message: 'Triggered ingestion for activity 987654'
    })
    expect(dispatchTask).toHaveBeenCalledExactlyOnceWith(
      'ingest-strava-activity',
      {
        userId: 'user-1',
        activityId: 987654,
        isUpdate
      },
      {
        concurrencyKey: 'user-1',
        tags: ['user:user-1'],
        debounce: {
          key: 'strava-activity:user-1:987654',
          delaySec: 15
        }
      }
    )
  })
})

describe('runIngestStrava summary change detection', () => {
  const baseSummary = {
    id: 555,
    name: 'Morning Ride',
    sport_type: 'Ride',
    type: 'Ride',
    start_date: '2026-07-01T08:00:00.000Z',
    moving_time: 3600,
    elapsed_time: 3700,
    distance: 40000,
    total_elevation_gain: 500,
    commute: false,
    private: false,
    gear_id: 'b123'
  }
  const existingWorkout = {
    id: 'w-555',
    title: 'Morning Ride',
    type: 'Ride',
    date: new Date('2026-07-01T08:00:00.000Z'),
    durationSec: 3600,
    elapsedTimeSec: 3700,
    distanceMeters: 40000,
    elevationGain: 500,
    commute: false,
    isPrivate: false,
    gearId: 'b123',
    manuallyEditedFields: [],
    updatedAt: new Date('2026-07-02T00:00:00.000Z'),
    rawJson: { ...baseSummary }
  }

  beforeEach(() => {
    integrationFindUnique.mockReset().mockResolvedValue({
      id: 'int-strava',
      userId: 'user-1',
      provider: 'strava',
      ingestWorkouts: true,
      settings: {}
    })
    strava.fetchStravaActivities.mockReset()
    strava.fetchStravaActivityDetails.mockReset()
    workoutRepoMock.getByExternalId.mockReset()
    workoutRepoMock.getForUser.mockReset()
    workoutRepoMock.upsert.mockReset().mockResolvedValue({ isNew: false, record: { id: 'w-555' } })
  })

  function storedSummary(row: object) {
    workoutRepoMock.getForUser.mockResolvedValueOnce([
      { ...row, externalId: String(baseSummary.id) }
    ])
  }

  it('skips unchanged activities from batched summaries, including hidden copies', async () => {
    const activities = Array.from({ length: 205 }, (_, id) => ({ ...baseSummary, id }))
    strava.fetchStravaActivities.mockResolvedValueOnce([...activities])
    const stored = activities.map((rawJson) => ({ externalId: String(rawJson.id), rawJson }))
    workoutRepoMock.getByExternalId.mockImplementation(async (_, __, id) => stored[Number(id)])
    workoutRepoMock.getForUser.mockImplementation(
      async (owner, { where, includeDuplicates, select }) => {
        expect(owner).toBe('user-1')
        expect(where.source).toBe('strava')
        expect(includeDuplicates).toBe(true)
        expect(select).toEqual({ externalId: true, rawJson: true })
        return stored.filter((row) => where.externalId.in.includes(row.externalId)).reverse()
      }
    )
    const result = await runIngestStrava({
      userId: 'user-1',
      startDate: '2026-07-01',
      endDate: '2026-07-02'
    })
    expect(result).toMatchObject({ skipped: 205, counts: { workouts: 0 } })
    expect(strava.fetchStravaActivityDetails).not.toHaveBeenCalled()
    expect(workoutRepoMock.getByExternalId).not.toHaveBeenCalled()
    expect(workoutRepoMock.getForUser).toHaveBeenCalledTimes(3)
  })

  it('skips detail fetch when summary fields are unchanged or only the stored workout was corrected', async () => {
    strava.fetchStravaActivities.mockResolvedValueOnce([{ ...baseSummary }])
    storedSummary(existingWorkout)

    await runIngestStrava({
      userId: 'user-1',
      startDate: '2026-07-01T00:00:00Z',
      endDate: '2026-07-02T00:00:00Z'
    })
    expect(strava.fetchStravaActivityDetails).not.toHaveBeenCalled()

    strava.fetchStravaActivities.mockResolvedValueOnce([{ ...baseSummary }])
    storedSummary({
      ...existingWorkout,
      // Corrected before manuallyEditedFields existed
      title: 'Athlete Hand-Edited Title',
      distanceMeters: 41000
    })

    await runIngestStrava({
      userId: 'user-1',
      startDate: '2026-07-01T00:00:00Z',
      endDate: '2026-07-02T00:00:00Z'
    })
    expect(strava.fetchStravaActivityDetails).not.toHaveBeenCalled()
  })

  it.each([
    'average_watts',
    'weighted_average_watts',
    'max_watts',
    'average_heartrate',
    'max_heartrate',
    'trainer'
  ])('fetches once for changed %s even when detail differs from the list', async (field) => {
    const trainer = field === 'trainer'
    const summary = { ...baseSummary, [field]: trainer ? true : 150.1 }
    const original = { ...baseSummary, [field]: trainer ? false : 130 }
    storedSummary({ ...existingWorkout, rawJson: original })
    strava.fetchStravaActivities.mockResolvedValueOnce([summary])
    strava.fetchStravaActivityDetails.mockResolvedValueOnce(original)
    const window = { userId: 'user-1', startDate: '2026-07-01', endDate: '2026-07-02' }
    await runIngestStrava(window)
    const stored = workoutRepoMock.upsert.mock.calls[0]![4]
    expect(stored.rawJson[field]).toBe(trainer ? false : 130)
    storedSummary({ ...stored, title: 'Edited' })
    strava.fetchStravaActivities.mockResolvedValueOnce([
      { ...summary, [field]: trainer ? true : 150.4 }
    ])
    await runIngestStrava(window)
    expect(strava.fetchStravaActivityDetails).toHaveBeenCalledTimes(1)
  })

  it('imports the other activities when Strava no longer has one of the list', async () => {
    const [gone, next] = [1, 2].map((id) => ({ ...baseSummary, id }))
    strava.fetchStravaActivities.mockResolvedValueOnce([gone, next])
    workoutRepoMock.getForUser.mockResolvedValue([])
    strava.fetchStravaActivityDetails.mockImplementation(async (_: unknown, id: number) =>
      id === 1 ? null : next
    )

    const result = await runIngestStrava({
      userId: 'user-1',
      startDate: '2026-07-01',
      endDate: '2026-07-02'
    })

    expect(result).toMatchObject({ success: true, skipped: 1 })
    expect(workoutRepoMock.upsert).toHaveBeenCalledTimes(1)
  })

  it('fetches details and updates when an unedited Strava summary field changed', async () => {
    const renamed = { ...baseSummary, name: 'Renamed on Strava', gear_id: 'b999' }
    strava.fetchStravaActivities.mockResolvedValueOnce([renamed])
    storedSummary(existingWorkout)
    strava.fetchStravaActivityDetails.mockResolvedValueOnce(renamed)

    await runIngestStrava({
      userId: 'user-1',
      startDate: '2026-07-01T00:00:00Z',
      endDate: '2026-07-02T00:00:00Z'
    })

    expect(strava.fetchStravaActivityDetails).toHaveBeenCalledTimes(1)
    expect(workoutRepoMock.upsert).toHaveBeenCalledTimes(1)
  })
})
