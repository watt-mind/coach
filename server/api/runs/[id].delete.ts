import { requireAuth } from '../../utils/auth-guard'
import { activityRecommendationRepository } from '../../utils/repositories/activityRecommendationRepository'
import { cancelTaskRun, getTaskRun, listActiveTaskRuns } from '../../utils/task-dispatcher'
import { publishTaskRunUpdateEvent } from '../../utils/task-run-events'
import { prisma } from '../../utils/db'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import { nutritionRepository } from '../../utils/repositories/nutritionRepository'
import { failCanceledStructureGenerationRun } from '../../utils/structure-generation-run'
import { getStatusWithoutRun } from '../../../shared/analysis-status'

const UNFINISHED_ANALYSIS = ['PENDING', 'PROCESSING']
/** Tasks that keep their status on the analyzed record, with the tag that names the record. */
const ANALYSIS_RECORDS: Record<string, string> = {
  'analyze-workout': 'workout',
  'analyze-plan-adherence': 'workout',
  'analyze-wellness': 'wellness',
  'analyze-nutrition': 'nutrition'
}
const STRUCTURE_TASKS = ['generate-structured-workout', 'adjust-structured-workout']

function taggedId(tags: string[], kind: string) {
  const prefix = `${kind}:`
  return tags.find((tag) => tag.startsWith(prefix))?.slice(prefix.length)
}

/**
 * Whether another run of the same task still works on the same record. The status on the record is
 * then about that run. Without an answer it counts as one: a status that nobody ends expires.
 */
async function isTakenOver(taskIdentifier: string, userId: string, runId: string, tag: string) {
  try {
    const active = await listActiveTaskRuns(taskIdentifier, userId)
    return active.some((run) => run.id !== runId && run.tags.includes(tag))
  } catch (error) {
    console.warn(`Failed to look for other runs beside ${runId}:`, error)
    return true
  }
}

/**
 * A cancelled repeat leaves the earlier result standing. An edit of the workout clears the scores of
 * a result that it outdates, so their loss says which of the two it was.
 */
async function statusWithoutRun(workoutId: string, userId: string) {
  const workout = await prisma.workout.findFirst({
    where: { id: workoutId, userId },
    select: { aiAnalysis: true, aiAnalysisJson: true, overallScore: true }
  })
  if (!workout?.aiAnalysis && !workout?.aiAnalysisJson) return 'FAILED'
  const scores = (workout.aiAnalysisJson as { scores?: { overall?: number } } | null)?.scores
  return workout.overallScore == null && scores?.overall != null ? 'OUTDATED' : 'COMPLETED'
}

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)

  const runId = getRouterParam(event, 'id')
  if (!runId) {
    throw createError({ statusCode: 400, message: 'Missing run ID' })
  }

  try {
    const run = await getTaskRun(runId)
    if (!run) throw createError({ statusCode: 404, message: 'Run not found' })

    // Security check: Ensure the run belongs to the user via tags
    const hasUserTag = run.tags.includes(`user:${user.id}`)

    if (!hasUserTag) {
      throw createError({ statusCode: 404, message: 'Run not found' })
    }

    const result = await cancelTaskRun(runId)
    if (!result.canceled) {
      throw createError({
        statusCode: result.reason === 'NOT_FOUND' ? 404 : 409,
        message:
          result.reason === 'ALREADY_RUNNING'
            ? 'Redis tasks cannot be canceled after execution has started'
            : 'Run cannot be canceled'
      })
    }

    // A cancelled run cannot say so itself.
    await publishTaskRunUpdateEvent(user.id, run.taskIdentifier, runId, {
      status: 'CANCELED',
      startedAt: run.startedAt,
      finishedAt: new Date().toISOString(),
      tags: run.tags
    }).catch((error) => console.warn(`Failed to publish cancellation of run ${runId}:`, error))

    const reportId = taggedId(run.tags, 'report')
    if (reportId) {
      await prisma.report.updateMany({
        where: {
          id: reportId,
          userId: user.id,
          status: { in: ['PENDING', 'QUEUED', 'PROCESSING'] }
        },
        data: { status: 'FAILED' }
      })
    }

    const recommendationId = taggedId(run.tags, 'recommendation')
    if (recommendationId) {
      await activityRecommendationRepository.failUnfinished(recommendationId, user.id)
    }

    const analyzed = ANALYSIS_RECORDS[run.taskIdentifier]
    const recordId = analyzed && taggedId(run.tags, analyzed)
    if (
      recordId &&
      (await isTakenOver(run.taskIdentifier, user.id, run.id, `${analyzed}:${recordId}`))
    ) {
      return { success: true }
    }

    const workoutId = taggedId(run.tags, 'workout')
    if (workoutId && run.taskIdentifier === 'analyze-workout') {
      await workoutRepository.updateAnalysis(
        workoutId,
        UNFINISHED_ANALYSIS,
        { aiAnalysisStatus: await statusWithoutRun(workoutId, user.id) },
        { userId: user.id }
      )
    }
    if (workoutId && run.taskIdentifier === 'analyze-plan-adherence') {
      await prisma.planAdherence.updateMany({
        where: {
          workoutId,
          workout: { userId: user.id },
          analysisStatus: { in: UNFINISHED_ANALYSIS }
        },
        data: { analysisStatus: 'FAILED' }
      })
    }

    const wellnessId = taggedId(run.tags, 'wellness')
    if (wellnessId && run.taskIdentifier === 'analyze-wellness') {
      const wellness = await prisma.wellness.findFirst({
        where: { id: wellnessId, userId: user.id },
        select: { aiAnalysisJson: true }
      })
      await prisma.wellness.updateMany({
        where: { id: wellnessId, userId: user.id, aiAnalysisStatus: { in: UNFINISHED_ANALYSIS } },
        data: {
          aiAnalysisStatus: getStatusWithoutRun(undefined, !!wellness?.aiAnalysisJson)
        }
      })
    }

    const nutritionId = taggedId(run.tags, 'nutrition')
    if (nutritionId && run.taskIdentifier === 'analyze-nutrition') {
      const nutrition = await nutritionRepository.getById(nutritionId, user.id)
      await nutritionRepository.updateMany(
        { id: nutritionId, userId: user.id, aiAnalysisStatus: { in: UNFINISHED_ANALYSIS } },
        { aiAnalysisStatus: getStatusWithoutRun(undefined, !!nutrition?.aiAnalysisJson) }
      )
    }

    if (STRUCTURE_TASKS.includes(run.taskIdentifier)) {
      await failCanceledStructureGenerationRun(runId, user.id)
    }

    return { success: true }
  } catch (error: any) {
    if (error.statusCode) throw error

    console.error(`Failed to cancel run ${runId}:`, error)
    throw createError({ statusCode: 500, message: 'Failed to cancel run' })
  }
})
