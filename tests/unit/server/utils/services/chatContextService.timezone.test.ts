import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { buildAthleteContext } from '../../../../../server/utils/services/chatContextService'
import { prisma } from '../../../../../server/utils/db'
import { generateTrainingContext } from '../../../../../server/utils/training-metrics'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { wellnessRepository } from '../../../../../server/utils/repositories/wellnessRepository'

// No body measurements: the profile weight is the current one
vi.mock('../../../../../server/utils/repositories/bodyMeasurementRepository', () => ({
  bodyMeasurementRepository: { getLatestForMetric: async () => null }
}))

// Mock dependencies
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    goal: { findMany: vi.fn() },
    event: { findMany: vi.fn().mockResolvedValue([]) },
    userNutritionSettings: { findUnique: vi.fn().mockResolvedValue(null) },
    plannedWorkout: { findMany: vi.fn(), findFirst: vi.fn() },
    trainingAvailability: { findMany: vi.fn() },
    weeklyTrainingPlan: { findFirst: vi.fn() },
    trainingPlan: { findFirst: vi.fn() },
    integration: { findUnique: vi.fn() },
    calendarNote: { findMany: vi.fn().mockResolvedValue([]) },
    athleteJourneyEvent: { findMany: vi.fn().mockResolvedValue([]) }
  }
}))

vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getByUserId: vi.fn().mockResolvedValue([])
  }
}))

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getForUser: vi.fn().mockResolvedValue([])
  }
}))

vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {
    getForUser: vi.fn().mockResolvedValue([])
  }
}))

vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: {
    getForUser: vi.fn().mockResolvedValue([])
  }
}))

vi.mock('../../../../../server/utils/training-metrics', () => ({
  generateTrainingContext: vi.fn().mockResolvedValue({}),
  formatTrainingContextForPrompt: vi.fn().mockReturnValue('Mocked Training Context')
}))

describe('chatContextService Timezone Handling', () => {
  const userId = 'user-123'

  beforeEach(() => {
    vi.clearAllMocks()
    // Mock date to Wednesday, Feb 11, 2026, 02:20 UTC
    // In America/New_York, this is Tuesday, Feb 10, 2026, 21:20
    vi.setSystemTime(new Date('2026-02-11T02:20:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('should show correct "Today" for New York user when it is late night UTC but still evening in NY', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      name: 'NY Athlete',
      timezone: 'America/New_York',
      aiPersona: 'Supportive'
    } as any)

    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null)

    const result = await buildAthleteContext(userId)

    // Expected Today: Tuesday, February 10, 2026
    expect(result.systemInstruction).toContain('**Today (Tuesday)**: Feb 10, 2026')
    expect(result.systemInstruction).toContain("**Today's Date**: Tuesday, February 10, 2026")
    expect(result.systemInstruction).toContain('"Tomorrow" = Wednesday, Feb 11, 2026')
  })

  it('should show correct "Today" for Tokyo user (ahead of UTC)', async () => {
    // Current time: Wednesday, Feb 11, 02:20 UTC
    // Tokyo (UTC+9): Wednesday, Feb 11, 11:20 AM
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      name: 'Tokyo Athlete',
      timezone: 'Asia/Tokyo',
      aiPersona: 'Supportive'
    } as any)

    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null)

    const result = await buildAthleteContext(userId)

    // Expected Today: Wednesday, February 11, 2026
    expect(result.systemInstruction).toContain('**Today (Wednesday)**: Feb 11, 2026')
    expect(result.systemInstruction).toContain("**Today's Date**: Wednesday, February 11, 2026")
  })

  it('should correctly format Goal dates without double-shifting', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      name: 'NY Athlete',
      timezone: 'America/New_York',
      aiPersona: 'Supportive'
    } as any)

    // Goal set for Feb 15 (UTC midnight)
    const goalDate = new Date('2026-02-15T00:00:00Z')
    vi.mocked(prisma.goal.findMany).mockResolvedValue([
      {
        priority: 1,
        title: 'Target Goal',
        type: 'STRENGTH',
        targetDate: goalDate,
        events: [],
        createdAt: new Date('2026-01-01T12:00:00Z')
      }
    ] as any)

    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null)

    const result = await buildAthleteContext(userId)

    // Should NOT show Feb 14 (which would happen if we shifted Feb 15 00:00 UTC by -5h)
    expect(result.context).toContain('Target: 2026-02-15')
    expect(result.context).not.toContain('Target: 2026-02-14')
  })
})

describe('CW-193: chat context honors distance/temperature unit preferences', () => {
  const userId = 'user-123'

  beforeEach(() => {
    vi.clearAllMocks()
    vi.setSystemTime(new Date('2026-02-11T02:20:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders recent workout distance in Miles for a Miles/Fahrenheit athlete, never hard-coded km', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      name: 'Billy Rusk',
      timezone: 'America/New_York',
      aiPersona: 'Supportive',
      distanceUnits: 'Miles',
      temperatureUnits: 'Fahrenheit'
    } as any)

    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null)
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      {
        id: 'workout-1',
        date: new Date('2026-02-10T12:00:00Z'),
        title: 'Morning Ride',
        type: 'Ride',
        durationSec: 3600,
        distanceMeters: 40233.6 // 25 miles
      }
    ] as any)

    const result = await buildAthleteContext(userId)

    expect(result.context).toContain('25.00 mi')
    expect(result.context).not.toContain('km')
    expect(result.systemInstruction).toContain('**Miles** for distance/pace/elevation')
    expect(result.systemInstruction).toContain('**Fahrenheit** for temperature')
  })

  it('renders recent workout distance in Kilometers for a metric-preference athlete', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      name: 'Metric Athlete',
      timezone: 'Europe/Brussels',
      aiPersona: 'Supportive',
      distanceUnits: 'Kilometers',
      temperatureUnits: 'Celsius'
    } as any)

    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null)
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      {
        id: 'workout-2',
        date: new Date('2026-02-10T12:00:00Z'),
        title: 'Morning Ride',
        type: 'Ride',
        durationSec: 3600,
        distanceMeters: 40000 // 40 km
      }
    ] as any)

    const result = await buildAthleteContext(userId)

    expect(result.context).toContain('40.00 km')
    expect(result.context).not.toMatch(/\d+\.\d+\s*mi\b/)
    expect(result.systemInstruction).toContain('**Kilometers** for distance/pace/elevation')
    expect(result.systemInstruction).toContain('**Celsius** for temperature')
  })
})

describe('chat context recent days and readiness', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // 9 March, 02:20 UTC is 8 March, 21:20 in New York
    vi.setSystemTime(new Date('2026-03-09T02:20:00Z'))
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      name: 'NY Athlete',
      timezone: 'America/New_York'
    } as any)
    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('covers seven local days, today included', async () => {
    await buildAthleteContext('user-123')

    // Midnight of 2 March in New York, and the stored day 2 March
    expect(vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]!.startDate).toEqual(
      new Date('2026-03-02T05:00:00Z')
    )
    expect(vi.mocked(wellnessRepository.getForUser).mock.calls[0]![1]!.startDate).toEqual(
      new Date('2026-03-02T00:00:00Z')
    )
  })

  it('words readiness by its stored scale', async () => {
    vi.mocked(wellnessRepository.getForUser).mockResolvedValue([
      { date: new Date('2026-03-08T00:00:00Z'), readiness: 85 },
      { date: new Date('2026-03-07T00:00:00Z'), readiness: 9 }
    ] as any)

    const { context } = await buildAthleteContext('user-123')

    expect(context).toContain('Readiness: 85%')
    expect(context).toContain('Readiness: 9/10')
    expect(context).not.toContain('850%')
  })

  it('sums up fourteen local days up to the end of today', async () => {
    await buildAthleteContext('user-123')

    // From midnight of 23 February (UTC-5) to the end of 8 March (UTC-4)
    expect(vi.mocked(generateTrainingContext).mock.calls[0]!.slice(1, 3)).toEqual([
      new Date('2026-02-23T05:00:00Z'),
      new Date('2026-03-09T03:59:59.999Z')
    ])
  })

  it('ends an Intervals.icu note on its last day and leaves out one that is over', async () => {
    const note = (title: string, start: string, end: string) => ({
      title,
      category: 'SICK',
      source: 'intervals',
      startDate: new Date(start),
      endDate: new Date(end),
      rawJson: { end_date_local: `${end}T00:00:00` }
    })
    vi.mocked(prisma.calendarNote.findMany).mockResolvedValueOnce([
      note('Flu', '2026-02-20', '2026-03-05'),
      note('Cold', '2026-02-18', '2026-02-23')
    ] as any)

    const { context } = await buildAthleteContext('user-123')

    expect(context).toContain('**2026-02-20 to 2026-03-04** [PERIOD]: **Flu**')
    expect(context).not.toContain('Cold')
  })
})
