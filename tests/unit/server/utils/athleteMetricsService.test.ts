import { beforeEach, describe, expect, it, vi } from 'vitest'

import { findSportProfile } from '../../../../shared/sport-family'
import { sportSettingsRepository } from '../../../../server/utils/repositories/sportSettingsRepository'
import { userRepository } from '../../../../server/utils/repositories/userRepository'
import { metabolicService } from '../../../../server/utils/services/metabolicService'
import { getUserLocalDate } from '../../../../server/utils/date'
import { isNutritionTrackingEnabled } from '../../../../server/utils/nutrition/feature'
import { refreshStoredFuelingPlans } from '../../../../server/utils/nutrition/refresh-stored-fueling'
import {
  athleteMetricsService,
  ThresholdConflictError
} from '../../../../server/utils/athleteMetricsService'
import { bodyMetricResolver } from '../../../../server/utils/services/bodyMetricResolver'
import { calculateProfileHrZones } from '../../../../server/utils/zones'
import { buildPowerZonesFromFtp } from '../../../../shared/sport-zones'

const {
  findUniqueUserMock,
  updateUserMock,
  findUniqueWorkoutMock,
  findManySportSettingsMock,
  updateSportSettingsMock,
  findManyGoalMock,
  updateGoalMock,
  findManyRecommendationMock,
  createWellnessMock,
  updateManyMock,
  createHistoryMock,
  createHistoriesMock
} = vi.hoisted(() => ({
  findUniqueUserMock: vi.fn(),
  updateUserMock: vi.fn(),
  findUniqueWorkoutMock: vi.fn(),
  findManySportSettingsMock: vi.fn(),
  updateSportSettingsMock: vi.fn(),
  findManyGoalMock: vi.fn(),
  updateGoalMock: vi.fn(),
  findManyRecommendationMock: vi.fn(),
  createWellnessMock: vi.fn(),
  updateManyMock: vi.fn(),
  createHistoryMock: vi.fn(),
  createHistoriesMock: vi.fn()
}))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: findUniqueUserMock,
      update: updateUserMock
    },
    workout: {
      findUnique: findUniqueWorkoutMock
    },
    sportSettings: {
      findMany: findManySportSettingsMock,
      update: updateSportSettingsMock
    },
    goal: {
      findMany: findManyGoalMock,
      update: updateGoalMock
    },
    wellness: {
      findUnique: vi.fn(),
      create: createWellnessMock
    },
    metricHistory: {
      create: createHistoryMock,
      createMany: createHistoriesMock
    },
    recommendation: {
      findMany: findManyRecommendationMock,
      updateMany: updateManyMock
    }
  }
}))

vi.mock('../../../../server/utils/repositories/userRepository', () => ({
  userRepository: {
    getById: vi.fn()
  }
}))

vi.mock('../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getDefault: vi.fn(),
    getByUserId: vi.fn(async (): Promise<any[]> => []),
    getForActivityType: vi.fn()
  }
}))

vi.mock('../../../../server/utils/zones', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../server/utils/zones')>()),
  calculatePowerZones: vi.fn(() => [{ name: 'Z1', min: 0, max: 100 }]),
  calculateHrZones: vi.fn(() => [{ name: 'HRZ1', min: 0, max: 120 }]),
  calculatePaceZones: vi.fn(() => [{ name: 'PZ1', min: 0, max: 4 }]),
  calculateProfileHrZones: vi.fn(() => [{ name: 'HRZ1', min: 0, max: 120 }])
}))

vi.mock('../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    calculateFuelingPlanForDate: vi.fn()
  }
}))

vi.mock('../../../../server/utils/date', () => ({
  getUserLocalDate: vi.fn(),
  getUserTimezone: vi.fn()
}))

vi.mock('../../../../server/utils/nutrition/refresh-stored-fueling', async (importOriginal) => ({
  upcomingFuelingDays: (
    await importOriginal<
      typeof import('../../../../server/utils/nutrition/refresh-stored-fueling')
    >()
  ).upcomingFuelingDays,
  refreshStoredFuelingPlans: vi.fn()
}))

vi.mock('../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn()
}))

describe('athleteMetricsService.resolveThresholdRecommendations', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    updateManyMock.mockResolvedValue({ count: 1 })
    findManyGoalMock.mockResolvedValue([])
  })

  it('resolves workout recommendations for max hr and threshold pace', async () => {
    findManyRecommendationMock.mockResolvedValue([
      { id: 'reached', metric: 'MAX_HR', history: { newValue: 189 } },
      { id: 'still-higher', metric: 'MAX_HR', history: { newValue: 195 } },
      { id: 'pace', metric: 'THRESHOLD_PACE', history: { newValue: 240 } }
    ])
    await athleteMetricsService.resolveThresholdRecommendations('user-1', {
      maxHr: 190,
      thresholdPace: 4.1
    })

    expect(updateManyMock).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        metric: { in: ['MAX_HR', 'THRESHOLD_PACE'] },
        status: 'ACTIVE',
        sourceType: 'workout',
        id: { in: ['reached', 'pace'] }
      },
      data: {
        status: 'COMPLETED',
        completedAt: expect.any(Date)
      }
    })
  })

  it('applies completed FTP recommendations to user, default profile, matching sport profile, and goals', async () => {
    findUniqueUserMock.mockResolvedValue({ id: 'user-1', ftp: 150, lthr: 160, maxHr: 180 })
    findUniqueWorkoutMock.mockResolvedValue({ type: 'Ride' })
    findManySportSettingsMock.mockResolvedValue([])
    updateUserMock.mockResolvedValue({ id: 'user-1', ftp: 166 })
    updateSportSettingsMock.mockResolvedValue({})

    const { sportSettingsRepository } =
      await import('../../../../server/utils/repositories/sportSettingsRepository')
    vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({
      id: 'default-profile'
    } as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      id: 'ride-profile'
    } as any)

    const applied = await athleteMetricsService.applyThresholdRecommendation({
      userId: 'user-1',
      sourceType: 'workout',
      metric: 'FTP',
      history: {
        newValue: 166,
        workoutId: 'workout-1'
      }
    })

    expect(applied).toBe(true)
    expect(updateUserMock).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { ftp: 166 }
    })
    expect(updateSportSettingsMock).toHaveBeenCalledWith({
      where: { id: 'default-profile' },
      data: {
        ftp: 166,
        powerZones: [{ name: 'Z1', min: 0, max: 100 }]
      }
    })
    expect(updateSportSettingsMock).toHaveBeenCalledWith({
      where: { id: 'ride-profile' },
      data: {
        ftp: 166,
        powerZones: [{ name: 'Z1', min: 0, max: 100 }]
      }
    })
    expect(findManyGoalMock).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        status: 'ACTIVE'
      }
    })
  })

  it('stores an applied threshold pace recommendation (s/km) as m/s', async () => {
    findUniqueUserMock.mockResolvedValue({ id: 'user-1' })
    findUniqueWorkoutMock.mockResolvedValue(null)

    const { sportSettingsRepository } =
      await import('../../../../server/utils/repositories/sportSettingsRepository')
    vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({
      id: 'default-profile'
    } as any)
    const { calculatePaceZones } = await import('../../../../server/utils/zones')

    await athleteMetricsService.applyThresholdRecommendation({
      userId: 'user-1',
      sourceType: 'workout',
      metric: 'THRESHOLD_PACE',
      history: { newValue: 250 }
    })

    expect(calculatePaceZones).toHaveBeenCalledWith(4)
    expect(updateSportSettingsMock).toHaveBeenCalledWith({
      where: { id: 'default-profile' },
      data: { thresholdPace: 4, paceZones: [{ name: 'PZ1', min: 0, max: 4 }] }
    })
  })

  it.each([
    {
      metric: 'MAX_HR',
      oldValue: 200,
      newValue: 195,
      type: 'Run',
      defaultArgs: [160, 195],
      runArgs: [175, 195]
    },
    {
      metric: 'LTHR',
      oldValue: 175,
      newValue: 170,
      type: 'Ride',
      defaultArgs: [170, 185],
      runArgs: [170, 200]
    }
  ])(
    'calculates $metric zones from each profile own counterpart threshold',
    async ({ metric, oldValue, newValue, type, defaultArgs, runArgs }) => {
      findUniqueUserMock.mockResolvedValue({ id: 'user-1', lthr: 160, maxHr: 185 })
      findUniqueWorkoutMock.mockResolvedValue({ type })
      const { sportSettingsRepository } =
        await import('../../../../server/utils/repositories/sportSettingsRepository')
      // The default profile has no thresholds of its own: user values apply.
      vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({
        id: 'default-profile',
        lthr: null,
        maxHr: null
      } as any)
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        id: 'run-profile',
        lthr: 175,
        maxHr: 200
      } as any)
      await athleteMetricsService.applyThresholdRecommendation({
        userId: 'user-1',
        sourceType: 'workout',
        metric,
        history: { oldValue, newValue, workoutId: 'workout-1' }
      })

      expect(calculateProfileHrZones).toHaveBeenCalledWith(defaultArgs[0], defaultArgs[1])
      for (const [id, args] of [
        ['default-profile', defaultArgs],
        ['run-profile', runArgs]
      ] as const) {
        expect(updateSportSettingsMock).toHaveBeenCalledWith({
          where: { id },
          data: expect.objectContaining({
            hrZones: vi.mocked(calculateProfileHrZones).mock.results[0]!.value
          })
        })
      }
    }
  )
})

describe('athleteMetricsService.applyThresholdRecommendation for a run', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['FTP', 'LTHR'])('stores the %s only in the run profile', async (metric) => {
    findUniqueUserMock.mockResolvedValue({ id: 'user-1', ftp: 200, lthr: 160, maxHr: 185 })
    findUniqueWorkoutMock.mockResolvedValue({ type: 'Run' })
    const { sportSettingsRepository } =
      await import('../../../../server/utils/repositories/sportSettingsRepository')
    vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({ id: 'default' } as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({ id: 'run' } as any)

    await athleteMetricsService.applyThresholdRecommendation({
      userId: 'user-1',
      sourceType: 'workout',
      metric,
      history: { newValue: 300, workoutId: 'workout-1' }
    })

    expect(updateUserMock).not.toHaveBeenCalled()
    expect(updateSportSettingsMock.mock.calls.map(([call]) => call.where.id)).toEqual(['run'])
  })
})

describe('athleteMetricsService.applyThresholdRecommendation target and stale values (CW-1327)', () => {
  const profile = {
    default: { id: 'default', name: 'Default', isDefault: true, types: [], lthr: 160 },
    ride: { id: 'ride', name: 'Ride', types: ['Ride'], lthr: 160 },
    run: { id: 'run', name: 'Run', types: ['Run'], lthr: 170, thresholdPace: 3 }
  }
  const setUp = (profiles: any[] = Object.values(profile), user = {}) => {
    findUniqueUserMock.mockResolvedValue({ id: 'user-1', ftp: 200, lthr: 160, maxHr: 185, ...user })
    findUniqueWorkoutMock.mockResolvedValue(null)
    findManyGoalMock.mockResolvedValue([])
    vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue(
      profiles.find((stored) => stored.isDefault)
    )
    vi.mocked(sportSettingsRepository.getByUserId).mockResolvedValue(profiles)
  }
  const apply = (metric: string, history: object, status = 'ACTIVE') =>
    athleteMetricsService.applyThresholdRecommendation({
      userId: 'user-1',
      sourceType: 'workout',
      metric,
      status,
      history
    })
  const updatedProfiles = () => updateSportSettingsMock.mock.calls.map(([call]) => call.where.id)
  const expectRefused = async (result: Promise<unknown>) => {
    await expect(result).rejects.toBeInstanceOf(ThresholdConflictError)
    expect(updateUserMock).not.toHaveBeenCalled()
    expect(updateSportSettingsMock).not.toHaveBeenCalled()
  }

  beforeEach(() => {
    vi.clearAllMocks()
    setUp()
  })

  it('saves an inherited pace to its source for a workout without a recorded profile id', async () => {
    const settings = findSportProfile(
      [{ id: 'trail', types: ['TrailRun'], lthr: 165 }, profile.run],
      'TrailRun'
    )
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(settings)
    findUniqueWorkoutMock.mockResolvedValue({ type: 'TrailRun' })
    await apply('THRESHOLD_PACE', { oldValue: 1000 / 3, newValue: 250, workoutId: 'trail-1' })
    expect(updatedProfiles()).toEqual(['run'])
  })

  it('stores a running pace only in the run profile', async () => {
    await apply('THRESHOLD_PACE', { oldValue: 1000 / 3, newValue: 250, sportProfileId: 'run' })

    expect(updatedProfiles()).toEqual(['run'])
  })

  it.each([
    ['its profile id', { sportProfileId: 'run', sportName: 'Renamed' }],
    ['only its profile name', { sportName: 'Run' }]
  ])('keeps to the run profile by %s', async (_case, target) => {
    findUniqueWorkoutMock.mockResolvedValue({ type: 'TrailRun' })
    await apply('LTHR', { oldValue: 170, newValue: 178, workoutId: 'edited', ...target })

    expect(updateUserMock).not.toHaveBeenCalled()
    expect(updatedProfiles()).toEqual(['run'])
  })

  it.each([
    ['LTHR', 'Ride', { oldValue: 170, newValue: 178, sportProfileId: 'run' }],
    ['LTHR', 'Ride', { oldValue: 170, newValue: 178, sportName: 'Run' }],
    ['THRESHOLD_PACE', 'Wheelchair', { newValue: 250, sportProfileId: 'run' }],
    ['THRESHOLD_PACE', 'WheelchairRun', { newValue: 250, sportProfileId: 'run' }],
    ['THRESHOLD_PACE', 'Walk', { newValue: 250, sportProfileId: 'default' }],
    [
      'LTHR',
      'Run',
      { oldValue: 160, newValue: 172, workoutType: 'Walk', sportProfileId: 'default' }
    ]
  ])('refuses a %s whose activity is a %s now', async (metric, type, history) => {
    findUniqueWorkoutMock.mockResolvedValue({ type })
    await expectRefused(apply(metric, { ...history, workoutId: 'edited' }))
  })

  it.each(['Ride', 'Cycling', 'MTB'])(
    'raises the general FTP with that of a profile for %s (CW-1482)',
    async (type) => {
      setUp([profile.default, { id: 'own', name: 'Bike', types: [type], ftp: 200 }])
      findUniqueWorkoutMock.mockResolvedValue({ type })

      await apply('FTP', {
        oldValue: 200,
        newValue: 220,
        workoutId: 'w',
        workoutType: type,
        sportProfileId: 'own'
      })

      expect(updateUserMock).toHaveBeenCalledTimes(1)
      expect(updatedProfiles()).toEqual(['default', 'own'])
    }
  )

  it('accepts a general value of a sport that got a profile since then', async () => {
    findUniqueWorkoutMock.mockResolvedValue({ type: 'Run' })
    const history = { oldValue: 160, newValue: 172, workoutId: 'run', workoutType: 'Run' }
    await apply('LTHR', { ...history, sportProfileId: 'default' })
    expect(updatedProfiles()).toContain('default')
  })

  it.each(['FTP', 'LTHR', 'MAX_HR', 'THRESHOLD_PACE'])(
    'refuses a %s whose workout was deleted',
    async (metric) => {
      const history = { newValue: metric === 'THRESHOLD_PACE' ? 250 : 260, workoutId: 'deleted' }
      await expectRefused(apply(metric, { ...history, sportProfileId: 'run' }))
      expect(createHistoryMock).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['FTP', 200, 250],
    ['LTHR', 160, 165],
    ['MAX_HR', 185, 190]
  ])(
    'logs an accepted general %s with the value from before',
    async (metric, oldValue, newValue) => {
      await apply(metric, { oldValue, newValue, sportProfileId: 'ride' })

      // `findFtpForDate` reads the changes that are logged as MANUAL.
      expect(createHistoryMock).toHaveBeenCalledExactlyOnceWith({
        data: {
          userId: 'user-1',
          type: metric,
          value: newValue,
          oldValue,
          source: 'MANUAL',
          date: expect.any(Date)
        }
      })
    }
  )

  it('logs the FTP that rides had, when their profile differs from the general one', async () => {
    setUp(
      [
        { ...profile.default, ftp: 240 },
        { ...profile.ride, ftp: 250 }
      ],
      { ftp: 240 }
    )
    await apply('FTP', { oldValue: 250, newValue: 262, sportProfileId: 'ride' })

    expect(createHistoryMock.mock.calls[0]![0].data).toMatchObject({ value: 262, oldValue: 250 })
  })

  it('logs no change of the general values for a value of one sport', async () => {
    await apply('LTHR', { oldValue: 170, newValue: 178, sportProfileId: 'run' })

    expect(createHistoryMock).not.toHaveBeenCalled()
  })

  it('still sets the general values for a ride whose workout is not recorded', async () => {
    await apply('LTHR', { oldValue: 160, newValue: 165, sportProfileId: 'ride' })

    expect(updateUserMock).toHaveBeenCalledTimes(1)
    expect(updatedProfiles()).toEqual(['default', 'ride'])
  })

  it('changes nothing when the recorded profile was deleted', async () => {
    await expectRefused(
      apply('LTHR', { oldValue: 170, newValue: 178, sportProfileId: 'deleted', sportName: 'Run' })
    )
  })

  it.each([
    ['LTHR', { oldValue: 165, newValue: 168 }],
    ['LTHR', { oldValue: 0, newValue: 172 }],
    ['THRESHOLD_PACE', { oldValue: 350, newValue: 340 }]
  ])('refuses a %s whose old value is no longer the current one', async (metric, values) => {
    await expectRefused(apply(metric, { ...values, sportProfileId: 'run' }))
  })

  it.each([
    ['merged behind another copy', { type: 'Ride', isDuplicate: true }],
    ['deleted', null]
  ])('changes nothing when the activity was %s', async (_case, workout) => {
    findUniqueWorkoutMock.mockResolvedValue(workout)
    await expectRefused(
      apply('LTHR', { oldValue: 160, newValue: 172, workoutId: 'w', sportProfileId: 'ride' })
    )
  })

  it('without an old value, accepts only an improvement', async () => {
    await expectRefused(apply('LTHR', { newValue: 168, sportProfileId: 'run' }))
    await expectRefused(apply('THRESHOLD_PACE', { newValue: 340, sportProfileId: 'run' }))

    await apply('LTHR', { newValue: 172, sportProfileId: 'run' })
    expect(updatedProfiles()).toEqual(['run'])
  })

  it('compares a run profile without its own value with nothing', async () => {
    setUp([profile.default, { ...profile.run, lthr: null }], { lthr: 165 })
    await apply('LTHR', { oldValue: 160, newValue: 172, sportProfileId: 'run' })

    expect(updatedProfiles()).toEqual(['run'])
  })

  it.each([
    ['a ride below', 'ride', 180, 184, false, ['ride']],
    ['a run above', 'run', 195, 199, true, ['default', 'run']]
  ])(
    'with %s the general maximum heart rate, only raises it',
    async (_case, sportProfileId, oldValue, newValue, updatesUser, updated) => {
      setUp(
        [
          { ...profile.default, maxHr: 195 },
          { ...profile.ride, maxHr: 180 },
          { ...profile.run, maxHr: 195 }
        ],
        { maxHr: 195 }
      )
      await apply('MAX_HR', { oldValue, newValue, sportProfileId })

      expect(updateUserMock).toHaveBeenCalledTimes(updatesUser ? 1 : 0)
      expect(updatedProfiles()).toEqual(updated)
    }
  )

  it('applies the maximum of a sport that follows a general value raised by another one', async () => {
    setUp(
      [
        { ...profile.default, maxHr: 190 },
        { ...profile.run, maxHr: null }
      ],
      { maxHr: 190 }
    )
    await apply('MAX_HR', { oldValue: 185, newValue: 195, sportProfileId: 'run' })
    expect(updatedProfiles()).toEqual(['default', 'run'])
  })

  it('brings the general values up to a profile that has the new value already', async () => {
    setUp(
      [
        { ...profile.default, ftp: 250 },
        { ...profile.ride, ftp: 262 }
      ],
      { ftp: 250 }
    )
    const history = { oldValue: 250, newValue: 262, sportProfileId: 'ride' }
    await expect(apply('FTP', history, 'COMPLETED')).resolves.toBe(true)
    expect(updateUserMock).not.toHaveBeenCalled()

    await apply('FTP', history)
    expect(updateUserMock.mock.calls[0]![0].data).toEqual({ ftp: 262 })
    expect(updatedProfiles()).toEqual(['default'])
  })

  it('writes nothing when the value is already set, also for a completed one', async () => {
    const history = { oldValue: 165, newValue: 170, sportProfileId: 'run' }

    await expect(apply('LTHR', history)).resolves.toBe(true)
    await expect(apply('LTHR', history, 'COMPLETED')).resolves.toBe(true)
    expect(updateSportSettingsMock).not.toHaveBeenCalled()
  })

  it('does not apply a completed one again after the athlete went back to the old value', async () => {
    await expectRefused(
      apply('LTHR', { oldValue: 170, newValue: 178, sportProfileId: 'run' }, 'COMPLETED')
    )
  })
})

describe('athleteMetricsService.applyThresholdRecommendation custom zones', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['FTP', 'LTHR', 'THRESHOLD_PACE'])('keeps custom zones for %s', async (metric) => {
    findUniqueUserMock.mockResolvedValue({ id: 'user-1', ftp: 200, lthr: 160, maxHr: 185 })
    findManyGoalMock.mockResolvedValue([])
    const custom = [{ name: 'Mine', min: 1, max: 2 }]
    const { sportSettingsRepository } =
      await import('../../../../server/utils/repositories/sportSettingsRepository')
    vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({
      id: 'default-profile',
      ftp: 200,
      lthr: 160,
      maxHr: 185,
      thresholdPace: 3,
      powerZones: custom,
      hrZones: custom,
      paceZones: custom
    } as any)

    await athleteMetricsService.applyThresholdRecommendation({
      userId: 'user-1',
      sourceType: 'workout',
      metric,
      history: { newValue: 250 }
    })

    const { data } = updateSportSettingsMock.mock.calls[0]![0]
    expect(data).not.toHaveProperty('powerZones')
    expect(data).not.toHaveProperty('hrZones')
    expect(data).not.toHaveProperty('paceZones')
  })
})

describe('athleteMetricsService.updateMetrics zone recalculation', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    findManyGoalMock.mockResolvedValue([])
    findManyRecommendationMock.mockResolvedValue([])
    const { userRepository } = await import('../../../../server/utils/repositories/userRepository')
    vi.mocked(userRepository.getById).mockResolvedValue({
      id: 'user-1',
      ftp: 250,
      lthr: 165,
      maxHr: 185
    } as any)
    findUniqueUserMock.mockResolvedValue({ ftp: 250, lthr: 165, maxHr: 185 })
    const { sportSettingsRepository } =
      await import('../../../../server/utils/repositories/sportSettingsRepository')
    vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({
      id: 'default-profile',
      ftp: 250,
      lthr: 165,
      maxHr: 185,
      powerZones: [{ name: 'Z1', min: 0, max: 100 }],
      hrZones: [{ name: 'HRZ1', min: 0, max: 120 }]
    } as any)
  })

  it('updates inherited LTHR and local max HR on their own profiles', async () => {
    const settings = findSportProfile(
      [
        { id: 'trail', types: ['TrailRun'], maxHr: 195 },
        { id: 'run', types: ['Run'], lthr: 165 }
      ],
      'TrailRun'
    )
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValueOnce(settings)
    await athleteMetricsService.updateMetrics(
      'user-1',
      { lthr: 167, maxHr: 197 },
      { sportType: 'TrailRun' }
    )
    const writes = new Map(
      updateSportSettingsMock.mock.calls.map(([call]) => [call.where.id, call.data])
    )
    expect(writes.get('run')).toMatchObject({ lthr: 167 })
    expect(writes.get('run')).not.toHaveProperty('maxHr')
    expect(writes.get('trail')).toMatchObject({ maxHr: 197 })
    expect(writes.get('trail')).not.toHaveProperty('lthr')
  })

  async function writtenZoneKeys(metrics: Record<string, number>) {
    await athleteMetricsService.updateMetrics('user-1', metrics)
    const { data } = updateSportSettingsMock.mock.calls[0]![0]
    return Object.keys(data).filter((key) => key.endsWith('Zones'))
  }

  it('preserves a one-watt custom bound when FTP is cleared', async () => {
    const { sportSettingsRepository } =
      await import('../../../../server/utils/repositories/sportSettingsRepository')
    vi.mocked(sportSettingsRepository.getDefault).mockResolvedValueOnce({
      id: 'default',
      ftp: 250,
      powerZones: [{ name: 'Z1', min: 0, max: 101 }]
    } as any)
    await athleteMetricsService.updateMetrics('user-1', { ftp: null })
    expect(updateSportSettingsMock.mock.calls[0]![0].data.powerZones).toBeUndefined()
  })
  it('removes generated power zones with the cleared FTP', async () => {
    await athleteMetricsService.updateMetrics('user-1', { ftp: null })
    expect(updateSportSettingsMock.mock.calls[0]![0].data.powerZones).toEqual([])
  })
  it('leaves zones alone when no threshold is supplied', async () => {
    expect(await writtenZoneKeys({})).toEqual([])
  })

  it('leaves zones alone when unchanged thresholds are re-sent', async () => {
    expect(await writtenZoneKeys({ ftp: 250, lthr: 165, maxHr: 185 })).toEqual([])
  })

  it.each([
    [{ ftp: 260 }, 'powerZones'],
    [{ lthr: 170 }, 'hrZones'],
    [{ maxHr: 190 }, 'hrZones']
  ])('recalculates only the zones affected by %o', async (metrics, zones) => {
    expect(await writtenZoneKeys(metrics)).toEqual([zones])
  })

  it('keeps custom zones when the thresholds change', async () => {
    const { sportSettingsRepository } =
      await import('../../../../server/utils/repositories/sportSettingsRepository')
    vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({
      id: 'default-profile',
      ftp: 250,
      lthr: 165,
      maxHr: 185,
      powerZones: [{ name: 'Custom', min: 0, max: 300 }],
      hrZones: [{ name: 'Custom', min: 0, max: 200 }]
    } as any)

    expect(await writtenZoneKeys({ ftp: 260, lthr: 170 })).toEqual([])
  })

  it('clears the power zones with the FTP and brings them back in their model', async () => {
    const stored: any = {
      id: 'default-profile',
      ftp: 250,
      powerZones: buildPowerZonesFromFtp(250),
      hrZones: [{ name: 'Custom', min: 0, max: 200 }]
    }
    vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue(stored)
    updateSportSettingsMock.mockImplementation(async ({ data }: any) => Object.assign(stored, data))

    await athleteMetricsService.updateMetrics('user-1', { ftp: null })
    expect(stored).toMatchObject({ ftp: null, powerZones: [] })

    await athleteMetricsService.updateMetrics('user-1', { ftp: 300 })
    expect(stored.powerZones).toEqual(buildPowerZonesFromFtp(300))
  })

  it('leaves emptied zones empty until their threshold changes', async () => {
    const { sportSettingsRepository } =
      await import('../../../../server/utils/repositories/sportSettingsRepository')
    vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({
      id: 'default-profile',
      ftp: 250,
      lthr: 165,
      maxHr: 185,
      powerZones: [],
      hrZones: [],
      zoneConfiguration: { clearedZones: { powerZones: {}, hrZones: {} } }
    } as any)

    expect(await writtenZoneKeys({})).toEqual([])
    updateSportSettingsMock.mockClear()
    expect(await writtenZoneKeys({ ftp: 250 })).toEqual([])
    updateSportSettingsMock.mockClear()
    expect(await writtenZoneKeys({ ftp: 260 })).toEqual(['powerZones'])
  })

  it('fills the empty zones of a new Default profile', async () => {
    const { sportSettingsRepository } =
      await import('../../../../server/utils/repositories/sportSettingsRepository')
    vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({
      id: 'default-profile',
      powerZones: [],
      hrZones: []
    } as any)

    expect(await writtenZoneKeys({ ftp: 250 })).toEqual(['powerZones', 'hrZones'])
  })
})

describe('athleteMetricsService.updateMetrics stored fueling plans', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    findManyGoalMock.mockResolvedValue([])
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(true)
    vi.mocked(getUserLocalDate).mockReturnValue(new Date('2026-07-21T00:00:00Z'))
    vi.mocked(userRepository.getById).mockResolvedValue({
      id: 'user-1',
      ftp: 250,
      weight: 70
    } as any)
  })

  it.each([
    ['rebuilds the next two weeks after a change', 68, 1],
    ['leaves the days ahead alone when nothing changed', 70, 0]
  ])('%s', async (_, weight, times) => {
    updateUserMock.mockResolvedValue({ id: 'user-1', ftp: 250, weight })

    await athleteMetricsService.updateMetrics('user-1', { weight })

    expect(metabolicService.calculateFuelingPlanForDate).toHaveBeenCalledTimes(1)
    expect(refreshStoredFuelingPlans).toHaveBeenCalledTimes(times)
    if (times) {
      const days = vi.mocked(refreshStoredFuelingPlans).mock.calls[0]![1]
      expect(days).toHaveLength(13)
      expect(days[0]).toEqual(new Date('2026-07-22T00:00:00Z'))
    }
  })
})

describe('athleteMetricsService.resolveThresholdRecommendations by profile', () => {
  const resolvedIds = () => updateManyMock.mock.calls[0]?.[0].where.id.in

  beforeEach(async () => {
    vi.clearAllMocks()
    findUniqueWorkoutMock.mockImplementation(async ({ where }) => ({ type: where.id }))
    const { sportSettingsRepository } =
      await import('../../../../server/utils/repositories/sportSettingsRepository')
    vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({ id: 'default' } as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockImplementation(
      async (_userId, type) => ({ id: type.toLowerCase() }) as any
    )
    vi.mocked(sportSettingsRepository.getByUserId).mockResolvedValue([
      { id: 'ride', types: ['Ride'] },
      { id: 'run', types: ['Run'] }
    ])
    findManyRecommendationMock.mockResolvedValue([
      { id: 'rec-ride', metric: 'FTP', history: { workoutId: 'Ride', sportProfileId: 'ride' } },
      { id: 'rec-run', metric: 'FTP', history: { workoutId: 'Run', sportProfileId: 'run' } },
      { id: 'rec-old', metric: 'FTP', history: { newValue: 250 } }
    ])
  })

  it('leaves the recommendation of a run profile open after a general change', async () => {
    await athleteMetricsService.resolveThresholdRecommendations('user-1', { ftp: 260 })

    expect(resolvedIds()).toEqual(['rec-ride', 'rec-old'])
  })

  it('finds the recommendation of a profile without a name by its id', async () => {
    await athleteMetricsService.resolveThresholdRecommendations(
      'user-1',
      { ftp: 260 },
      { id: 'run', name: null }
    )

    expect(resolvedIds()).toEqual(['rec-run'])
  })
})

describe('athleteMetricsService.applySportThresholdChanges', () => {
  const stored = [
    { id: 'default', name: 'Default', isDefault: true, ftp: 220, lthr: 160, maxHr: 185 },
    { id: 'run', name: 'Run', isDefault: false, ftp: null, lthr: 170, maxHr: 190 }
  ]

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(false)
    findManyGoalMock.mockResolvedValue([{ id: 'goal-1', metric: 'FTP (Watts)' }])
    findManyRecommendationMock.mockResolvedValue([
      { id: 'rec-default', history: { sportName: 'Default' } },
      { id: 'rec-run', history: { sportName: 'Run' } }
    ])
  })

  it('leaves recommendations open when no threshold changed', async () => {
    await athleteMetricsService.applySportThresholdChanges('user-1', stored, [
      { ...stored[0] },
      { ...stored[1], name: 'Running', warmupTime: 15 }
    ])

    expect(updateManyMock).not.toHaveBeenCalled()
    expect(updateGoalMock).not.toHaveBeenCalled()
  })

  it('resolves only the recommendation of the sport that changed', async () => {
    await athleteMetricsService.applySportThresholdChanges('user-1', stored, [
      { ...stored[0] },
      { ...stored[1], lthr: 172 }
    ])

    expect(updateManyMock).toHaveBeenCalledTimes(1)
    expect(updateManyMock.mock.calls[0]![0].where).toMatchObject({
      metric: { in: ['LTHR'] },
      id: { in: ['rec-run'] }
    })
    expect(updateGoalMock).not.toHaveBeenCalled()
  })

  it('leaves the pace of another sport open when the Default pace changes', async () => {
    findManyRecommendationMock.mockResolvedValue([
      { id: 'rec-default', metric: 'THRESHOLD_PACE', history: { sportName: 'Default' } },
      { id: 'rec-run', metric: 'THRESHOLD_PACE', history: { sportName: 'Run' } }
    ])
    await athleteMetricsService.applySportThresholdChanges('user-1', stored, [
      { ...stored[0], thresholdPace: 4 }
    ])

    expect(updateManyMock.mock.calls[0]![0].where.id).toEqual({ in: ['rec-default'] })
  })

  it('logs changes of the Default profile, so that earlier activities keep their FTP', async () => {
    await athleteMetricsService.applySportThresholdChanges('user-1', stored, [
      { ...stored[0], ftp: 250 },
      { ...stored[1], lthr: 172 }
    ])

    expect(createHistoriesMock).toHaveBeenCalledExactlyOnceWith({
      data: [
        {
          userId: 'user-1',
          type: 'FTP',
          value: 250,
          oldValue: 220,
          source: 'MANUAL',
          date: expect.any(Date)
        }
      ]
    })
  })

  const ride = {
    id: 'ride',
    name: 'Ride',
    types: ['Ride'],
    isDefault: false,
    ftp: 260,
    indoorFtp: 240
  }

  it.each([
    ['refreshes the fueling plans after a change of', [{ ...ride, indoorFtp: 250 }], 1],
    ['refreshes the fueling plans after removing the profile with', [], 1],
    ['refreshes the fueling plans after unassigning the rides of', [{ ...ride, types: [] }], 1],
    ['keeps the fueling plans without a change of', [ride], 0]
  ])('%s the indoor FTP', async (_name, saved, times) => {
    const refresh = vi.spyOn(athleteMetricsService, 'updateFuelingPlans').mockResolvedValue()
    vi.mocked(sportSettingsRepository.getByUserId).mockResolvedValueOnce([...stored, ...saved])

    await athleteMetricsService.applySportThresholdChanges('user-1', [...stored, ride], [])

    expect(refresh).toHaveBeenCalledTimes(times)
    refresh.mockRestore()
  })

  it.each([
    [250, 1],
    [240, 0]
  ])('follows an imported indoor FTP of %i', async (indoorFtp, times) => {
    const refresh = vi.spyOn(athleteMetricsService, 'updateFuelingPlans').mockResolvedValue()
    vi.mocked(sportSettingsRepository.getByUserId)
      .mockResolvedValueOnce([...stored, ride])
      .mockResolvedValueOnce([...stored, { ...ride, indoorFtp }])

    await athleteMetricsService.withFuelingFollowingIndoorFtp('user-1', async () => {})

    expect(refresh).toHaveBeenCalledTimes(times)
    refresh.mockRestore()
  })

  it('follows an indoor FTP that was saved before the import failed', async () => {
    const refresh = vi.spyOn(athleteMetricsService, 'updateFuelingPlans').mockResolvedValue()
    vi.mocked(sportSettingsRepository.getByUserId)
      .mockResolvedValueOnce([...stored, ride])
      .mockResolvedValueOnce([...stored, { ...ride, indoorFtp: 250 }])

    await expect(
      athleteMetricsService.withFuelingFollowingIndoorFtp('user-1', async () => {
        throw new Error('connection lost')
      })
    ).rejects.toThrow('connection lost')

    expect(refresh).toHaveBeenCalledTimes(1)
    refresh.mockRestore()
  })

  it('refreshes the fueling plans after the FTP of the Default profile is cleared', async () => {
    const refresh = vi.spyOn(athleteMetricsService, 'updateFuelingPlans').mockResolvedValue()

    await athleteMetricsService.applySportThresholdChanges('user-1', stored, [
      { id: stored[0]!.id, ftp: null }
    ])

    expect(refresh).toHaveBeenCalledOnce()
    refresh.mockRestore()
  })

  it('moves goal progress with the FTP of the Default profile', async () => {
    await athleteMetricsService.applySportThresholdChanges('user-1', stored, [
      { ...stored[0], ftp: 250 }
    ])

    expect(updateGoalMock).toHaveBeenCalledWith({
      where: { id: 'goal-1' },
      data: { currentValue: 250 }
    })
  })
})

describe('athleteMetricsService.updateMetrics', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    findManyGoalMock.mockResolvedValue([])
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(false)
    vi.mocked(userRepository.getById).mockResolvedValue({
      id: 'user-1',
      ftp: 250,
      timezone: 'America/Los_Angeles'
    } as any)
    findUniqueUserMock.mockResolvedValue({ ftp: 250, lthr: null, maxHr: null })
  })

  it('keeps recommendations open when a sync repeats the same threshold', async () => {
    await athleteMetricsService.updateMetrics('user-1', { ftp: 250 })

    expect(updateManyMock).not.toHaveBeenCalled()
  })

  it("records a weight on the athlete's own day", async () => {
    const day = new Date('2026-12-24T00:00:00Z')
    vi.mocked(getUserLocalDate).mockReturnValue(new Date(day))

    await athleteMetricsService.updateMetrics('user-1', { weight: 70 })

    expect(getUserLocalDate).toHaveBeenCalledWith('America/Los_Angeles', expect.any(Date))
    expect(createWellnessMock.mock.calls[0]![0].data.date).toEqual(day)
  })
})

describe('athleteMetricsService.withFuelingFollowingWeight', () => {
  it.each([
    [70, 71, 1],
    [70, 70, 0]
  ])('weight in use %s to %s refreshes the plans %s times', async (before, after, times) => {
    vi.clearAllMocks()
    vi.spyOn(bodyMetricResolver, 'resolveEffectiveWeight')
      .mockResolvedValueOnce({ value: before } as any)
      .mockResolvedValueOnce({ value: after } as any)
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(true)
    vi.mocked(getUserLocalDate).mockReturnValue(new Date('2026-03-04T00:00:00Z'))

    const saved = await athleteMetricsService.withFuelingFollowingWeight('user-1', async () => 'ok')

    expect(saved).toBe('ok')
    expect(refreshStoredFuelingPlans).toHaveBeenCalledTimes(times)
  })
})
