import { prisma } from './db'
import { dispatchTask } from './task-dispatcher'
import { auditLogRepository } from './repositories/auditLogRepository'
import { isWorkoutEligibleForAutomaticInsights } from './automatic-workout-insights'
import { allowsAutomaticAi } from './ai-consent'
import { isAnalysisInProgress } from '../../shared/analysis-status'

type AnalysisSource = 'AUTOMATIC' | 'MANUAL'

/** A workout whose analysis keeps failing must not cost an AI call on every sync. */
const MAX_AUTOMATIC_ATTEMPTS = 3

export type WorkoutAnalysisEnqueueResult = {
  queued: boolean
  status: string
  runId?: string
}

export async function enqueueWorkoutAnalysis(input: {
  workoutId: string
  userId: string
  currentStatus: string | null
  /** When the row last changed. With it, an analysis whose run died can be started again. */
  updatedAt?: Date | null
  source: AnalysisSource
  allowReanalysis?: boolean
}): Promise<WorkoutAnalysisEnqueueResult> {
  const currentStatus = input.currentStatus || 'NOT_STARTED'

  if (isAnalysisInProgress(currentStatus, input.updatedAt)) {
    return { queued: false, status: currentStatus }
  }
  const isInterrupted = currentStatus === 'PENDING' || currentStatus === 'PROCESSING'

  if (
    !input.allowReanalysis &&
    !isInterrupted &&
    currentStatus !== 'NOT_STARTED' &&
    currentStatus !== 'FAILED'
  ) {
    return { queued: false, status: currentStatus }
  }

  const claimed = await prisma.workout.updateMany({
    where: {
      id: input.workoutId,
      userId: input.userId,
      aiAnalysisStatus: input.currentStatus,
      // Deduplication may have hidden it since it was picked
      ...(input.source === 'AUTOMATIC' ? { isDuplicate: false } : {}),
      // Of two restarts of an interrupted analysis, only the first still finds this time.
      ...(isInterrupted ? { updatedAt: input.updatedAt! } : {})
    },
    data: { aiAnalysisStatus: 'PENDING' }
  })

  if (claimed.count === 0) {
    const latest = await prisma.workout.findFirst({
      where: { id: input.workoutId, userId: input.userId },
      select: { aiAnalysisStatus: true }
    })
    return { queued: false, status: latest?.aiAnalysisStatus || currentStatus }
  }

  try {
    const handle = await dispatchTask(
      'analyze-workout',
      { workoutId: input.workoutId, source: input.source },
      {
        tags: [`user:${input.userId}`, `workout:${input.workoutId}`],
        // No fixed job id: a finished job kept under it would swallow this request.
        // The status claim above is what prevents duplicates.
        concurrencyKey: input.userId
      }
    )

    return { queued: true, status: 'PENDING', runId: handle.id }
  } catch (error) {
    await prisma.workout.updateMany({
      where: {
        id: input.workoutId,
        userId: input.userId,
        aiAnalysisStatus: 'PENDING'
      },
      data: { aiAnalysisStatus: isInterrupted ? 'FAILED' : currentStatus }
    })
    throw error
  }
}

export async function enqueueAutomaticWorkoutAnalysesForUser(
  userId: string,
  options: { createdBefore?: Date } = {}
) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { aiAutoAnalyzeWorkouts: true, aiConsentGranted: true }
  })

  if (!user?.aiAutoAnalyzeWorkouts || !allowsAutomaticAi(user)) return { enabled: false, queued: 0 }

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  const candidates = await prisma.workout.findMany({
    where: {
      userId,
      date: { gte: thirtyDaysAgo },
      ...(options.createdBefore ? { createdAt: { lt: options.createdBefore } } : {}),
      isDuplicate: false,
      OR: [
        { aiAnalysisStatus: null },
        { aiAnalysisStatus: 'NOT_STARTED' },
        { aiAnalysisStatus: 'FAILED' },
        // Edited during its first analysis, which was then dropped
        { aiAnalysisStatus: 'OUTDATED', aiAnalysis: null }
      ]
    },
    select: { id: true, title: true, date: true, type: true, aiAnalysisStatus: true }
  })

  let queued = 0
  for (const workout of candidates) {
    if (!isWorkoutEligibleForAutomaticInsights(workout.type)) continue

    if (workout.aiAnalysisStatus === 'FAILED') {
      const attempts = await prisma.auditLog.count({
        where: {
          userId,
          action: 'AUTO_ANALYZE_WORKOUT',
          resourceType: 'Workout',
          resourceId: workout.id
        }
      })
      if (attempts >= MAX_AUTOMATIC_ATTEMPTS) continue
    }

    const result = await enqueueWorkoutAnalysis({
      workoutId: workout.id,
      userId,
      currentStatus: workout.aiAnalysisStatus,
      source: 'AUTOMATIC',
      allowReanalysis: workout.aiAnalysisStatus === 'OUTDATED'
    })

    if (!result.queued) continue
    queued++
    await auditLogRepository.log({
      userId,
      action: 'AUTO_ANALYZE_WORKOUT',
      resourceType: 'Workout',
      resourceId: workout.id,
      metadata: { title: workout.title, date: workout.date.toISOString() }
    })
  }

  return { enabled: true, queued }
}
