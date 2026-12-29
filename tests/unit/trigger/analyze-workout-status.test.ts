import { beforeEach, describe, expect, it, vi } from 'vitest'

import { analyzeWorkoutTask } from '../../../trigger/analyze-workout'
import { checkQuota } from '../../../server/utils/quotas/engine'

// No body measurements: the profile weight is the current one
vi.mock('../../../server/utils/repositories/bodyMeasurementRepository', () => ({
  bodyMeasurementRepository: { getLatestForMetric: async () => null }
}))

const { prisma, updateStatus, updateAnalysis } = vi.hoisted(() => ({
  prisma: {
    workout: { findUnique: vi.fn(), updateMany: vi.fn() },
    user: { findUnique: vi.fn() },
    emailPreference: { findUnique: vi.fn() },
    athleteJourneyEvent: { findMany: vi.fn() }
  },
  updateStatus: vi.fn(),
  updateAnalysis: vi.fn()
}))

vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userAnalysisQueue: {} }))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (config: any) => config,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/plans/recovery-need', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/plans/recovery-need')>()),
  loadRecoveryState: vi.fn(async () => ({ events: [], need: null, fitness: { day: null } }))
}))
vi.mock('../../../server/utils/services/wellnessEventService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/services/wellnessEventService')>()),
  getWellnessEventOverlaysForUser: vi.fn(async () => [])
}))
vi.mock('../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../server/utils/gemini', () => ({ generateStructuredAnalysis: vi.fn() }))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: async (workout: any) => workout
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { updateStatus, updateAnalysis }
}))
vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {}
}))
vi.mock('../../../server/utils/date', () => ({
  getUserTimezone: async () => 'UTC',
  getUserLocalDate: () => new Date('2026-11-11T00:00:00Z'),
  formatUserDate: () => '2026-11-11',
  calculateAge: vi.fn()
}))
vi.mock('../../../server/utils/ai-user-settings', () => ({ getUserAiSettings: vi.fn() }))
vi.mock('../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../server/utils/services/workout-summary-publish', () => ({
  publishWorkoutSummaryToIntervals: vi.fn()
}))
vi.mock('../../../server/utils/workout-insight-email', () => ({
  queueWorkoutInsightEmail: vi.fn()
}))
vi.mock('../../../server/utils/notifications', () => ({ createUserNotification: vi.fn() }))
vi.mock('../../../server/utils/services/thresholdDetectionService', () => ({
  thresholdDetectionService: {}
}))
vi.mock('../../../server/utils/services/pbDetectionService', () => ({ pbDetectionService: {} }))
vi.mock('../../../server/utils/workout-analysis-facts', () => ({
  buildWorkoutAnalysisFactsV2: vi.fn()
}))
vi.mock('../../../server/utils/services/workout-analysis-prompt', () => ({
  analysisSchema: {},
  buildAnalysisFactsPromptBlock: vi.fn(),
  buildAnalysisGuardrailInstructions: vi.fn(),
  buildWorkoutAnalysisData: vi.fn(),
  buildWorkoutAnalysisPrompt: vi.fn(),
  clampAnalysisScore: vi.fn(),
  getAnalysisSectionsGuidance: vi.fn(),
  getWorkoutTypeGuidance: vi.fn(),
  normalizeRunningCadence: vi.fn()
}))

describe('analysis status when automatic analysis is disabled after enqueue', () => {
  let status: string

  beforeEach(() => {
    vi.clearAllMocks()
    status = 'PENDING'
    updateAnalysis.mockImplementation(async (_id: string, statuses: string[], data: any) => {
      if (!statuses.includes(status)) return false
      status = data.aiAnalysisStatus
      return true
    })
    prisma.workout.findUnique.mockResolvedValue({
      id: 'workout-1',
      userId: 'athlete-1',
      date: new Date('2026-11-11T09:00:00Z'),
      type: 'Ride',
      exercises: []
    })
    prisma.user.findUnique.mockResolvedValue({ aiAutoAnalyzeWorkouts: false })
    prisma.emailPreference.findUnique.mockResolvedValue(null)
    prisma.athleteJourneyEvent.findMany.mockResolvedValue([])
    prisma.workout.updateMany.mockImplementation(async ({ where, data }: any) => {
      if (where.id !== 'workout-1' || where.aiAnalysisStatus !== status) return { count: 0 }
      status = data.aiAnalysisStatus
      return { count: 1 }
    })
  })

  it('releases the pending workout when its queued automatic job is skipped', async () => {
    const result = await (analyzeWorkoutTask as any).run({
      workoutId: 'workout-1',
      source: 'AUTOMATIC'
    })

    expect(result).toEqual({ success: true, skipped: true, reason: 'AUTO_ANALYZE_DISABLED' })
    expect(status).toBe('NOT_STARTED')
    expect(prisma.workout.updateMany).toHaveBeenCalledWith({
      where: { id: 'workout-1', aiAnalysisStatus: 'PROCESSING' },
      data: { aiAnalysisStatus: 'NOT_STARTED' }
    })
    expect(updateStatus).not.toHaveBeenCalled()
  })

  it('skips a queued automatic job after the AI permission was withdrawn', async () => {
    prisma.user.findUnique.mockResolvedValue({
      aiAutoAnalyzeWorkouts: true,
      aiConsentGranted: false
    })

    const result = await (analyzeWorkoutTask as any).run({
      workoutId: 'workout-1',
      source: 'AUTOMATIC'
    })

    expect(result).toEqual({ success: true, skipped: true, reason: 'AUTO_ANALYZE_DISABLED' })
    expect(status).toBe('NOT_STARTED')
  })

  it.each(['PROCESSING', 'COMPLETED', 'FAILED', 'QUOTA_EXCEEDED'])(
    'preserves a concurrent %s status',
    async (next) => {
      status = next
      await (analyzeWorkoutTask as any).run({ workoutId: 'workout-1', source: 'AUTOMATIC' })
      expect(status).toBe(next)
    }
  )

  it.each(['MANUAL', undefined] as const)('does not skip manual analysis (%s)', async (source) => {
    const result = await (analyzeWorkoutTask as any).run({ workoutId: 'workout-1', source })

    expect(result).toEqual({ success: true, skipped: true, reason: 'EMPTY_SESSION' })
    expect(prisma.workout.updateMany).not.toHaveBeenCalled()
    expect(status).toBe('SKIPPED_EMPTY')
    expect(updateAnalysis).toHaveBeenCalledWith('workout-1', ['PROCESSING'], {
      aiAnalysisStatus: 'SKIPPED_EMPTY'
    })
  })

  it.each([
    ['AUTOMATIC', 'automatic_workout_analysis'],
    ['MANUAL', 'workout_analysis']
  ])('takes a %s analysis from the %s allowance (CW-1246)', async (source, operation) => {
    prisma.workout.findUnique.mockResolvedValue({
      id: 'workout-1',
      userId: 'athlete-1',
      date: new Date('2026-11-11T09:00:00Z'),
      type: 'Ride',
      durationSec: 3600,
      exercises: []
    })
    prisma.user.findUnique.mockResolvedValue({
      aiAutoAnalyzeWorkouts: true,
      aiConsentGranted: true
    })
    vi.mocked(checkQuota).mockRejectedValueOnce({ statusCode: 429 })

    const result = await (analyzeWorkoutTask as any).run({ workoutId: 'workout-1', source })

    expect(result).toEqual({ success: false, reason: 'QUOTA_EXCEEDED' })
    expect(checkQuota).toHaveBeenCalledWith('athlete-1', operation)
  })

  it('claims a queued run before it reads the workout, so a later edit is not overwritten', async () => {
    let statusWhenRead = ''
    prisma.workout.findUnique.mockImplementation(async () => {
      statusWhenRead = status
      return null
    })

    await expect((analyzeWorkoutTask as any).run({ workoutId: 'workout-1' })).rejects.toThrow()

    expect(statusWhenRead).toBe('PROCESSING')
  })

  it('does not analyze a copy that deduplication has hidden', async () => {
    prisma.user.findUnique.mockResolvedValue({ aiAutoAnalyzeWorkouts: true })
    prisma.workout.findUnique.mockResolvedValue({
      id: 'workout-1',
      userId: 'athlete-1',
      date: new Date('2026-11-11T09:00:00Z'),
      type: 'Ride',
      isDuplicate: true,
      exercises: []
    })

    const result = await (analyzeWorkoutTask as any).run({
      workoutId: 'workout-1',
      source: 'AUTOMATIC'
    })

    expect(result).toEqual({ success: true, skipped: true, reason: 'DUPLICATE' })
    expect(status).toBe('NOT_STARTED')
  })
})
