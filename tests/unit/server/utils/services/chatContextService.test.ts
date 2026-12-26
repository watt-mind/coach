import { describe, it, expect, vi, beforeEach } from 'vitest'
import { buildAthleteContext } from '../../../../../server/utils/services/chatContextService'
import { prisma } from '../../../../../server/utils/db'
import { generateTrainingContext } from '../../../../../server/utils/training-metrics'

// Mock dependencies
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    goal: { findMany: vi.fn() },
    plannedWorkout: { findMany: vi.fn(), findFirst: vi.fn() },
    trainingAvailability: { findMany: vi.fn() },
    weeklyTrainingPlan: { findFirst: vi.fn() },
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

describe('chatContextService', () => {
  const userId = 'user-123'

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should use nickname in system instruction if present', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      name: 'John Doe',
      nickname: 'Johnny',
      timezone: 'UTC',
      aiPersona: 'Supportive'
    } as any)

    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null)

    const result = await buildAthleteContext(userId)

    expect(result.systemInstruction).toContain('Address the athlete as **Johnny**')
    expect(result.systemInstruction).toContain('**No Autonomous Follow-Up Claims**')
    expect(result.context).toContain('**Nickname**: Johnny')
  })

  it('says that Intervals.icu is not connected, so publishing is not offered', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ name: 'John', timezone: 'UTC' } as any)
    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    const notice = 'Intervals.icu**: not connected'

    vi.mocked(prisma.integration.findUnique).mockResolvedValueOnce(null)
    expect((await buildAthleteContext(userId)).context).toContain(notice)

    vi.mocked(prisma.integration.findUnique).mockResolvedValueOnce({ settings: {} } as any)
    expect((await buildAthleteContext(userId)).context).not.toContain(notice)
  })

  it('should use first name in system instruction if nickname is missing', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      name: 'John Doe',
      nickname: null,
      timezone: 'UTC',
      aiPersona: 'Supportive'
    } as any)

    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null)

    const result = await buildAthleteContext(userId)

    expect(result.systemInstruction).toContain('Address the athlete as **John**')
    expect(result.context).not.toContain('**Nickname**')
  })

  it('should adjust training context for today uncompleted planned TSS', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      name: 'John Doe',
      nickname: null,
      timezone: 'Europe/Brussels',
      aiPersona: 'Supportive'
    } as any)

    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null)

    await buildAthleteContext(userId)

    expect(generateTrainingContext).toHaveBeenCalledWith(
      userId,
      expect.any(Date),
      expect.any(Date),
      expect.objectContaining({
        timezone: 'Europe/Brussels',
        adjustForTodayUncompletedPlannedTSS: true
      })
    )
  })

  it('returns aiSettings so callers can reuse them without re-querying user settings (Finding 16)', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      name: 'John Doe',
      nickname: null,
      timezone: 'UTC',
      aiPersona: 'Supportive'
    } as any)
    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null)

    const result = await buildAthleteContext(userId)

    expect(result.aiSettings).toBeDefined()
    expect(result.userProfile?.timezone).toBe('UTC')
  })
})
