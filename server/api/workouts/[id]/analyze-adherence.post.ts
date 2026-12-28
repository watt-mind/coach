import { withPlanOfLeg } from '../../../utils/plan-leg'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { dispatchTask } from '../../../utils/task-dispatcher'
import { assertQuotaAllowed } from '../../../utils/quotas/http'
import { publishTaskRunStartedEvent } from '../../../utils/task-run-events'
import { isAnalysisProcessing } from '../../../../shared/analysis-status'
import { buildUserRunTags } from '../../../utils/trigger-run-tags'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const workoutId = getRouterParam(event, 'id')
  if (!workoutId) {
    throw createError({ statusCode: 400, message: 'Workout ID is required' })
  }

  const workout = await prisma.workout.findFirst({
    where: {
      id: workoutId,
      userId: (session.user as any).id
    },
    select: {
      id: true,
      type: true,
      plannedWorkoutId: true,
      plannedWorkout: { select: { id: true, type: true, title: true, structuredWorkout: true } },
      planAdherence: {
        select: { plannedWorkoutId: true, analysisStatus: true, updatedAt: true }
      }
    }
  })

  if (!workout) {
    throw createError({ statusCode: 404, message: 'Workout not found' })
  }

  if (!workout.plannedWorkoutId) {
    throw createError({ statusCode: 400, message: 'Workout is not linked to a plan' })
  }

  if (!(await withPlanOfLeg(workout)).isPlanComparable) {
    throw createError({
      statusCode: 400,
      message: 'The plan has no targets of its own for this leg, so it cannot be compared alone'
    })
  }

  // A second run beside a live one would cost a second AI call for the same comparison
  const running = workout.planAdherence
  if (
    running &&
    running.plannedWorkoutId === workout.plannedWorkoutId &&
    isAnalysisProcessing(running.analysisStatus, running.updatedAt)
  ) {
    return { success: true, status: 'PROCESSING' }
  }

  await assertQuotaAllowed(
    (session.user as any).id,
    'analyze_plan_adherence',
    'Plan comparison quota exceeded. Please wait or upgrade your plan.',
    event
  )

  try {
    const tags = buildUserRunTags((session.user as any).id, [`workout:${workout.id}`])
    const handle = await dispatchTask(
      'analyze-plan-adherence',
      {
        workoutId: workout.id,
        plannedWorkoutId: workout.plannedWorkoutId,
        requestedAt: new Date().toISOString()
      },
      {
        tags
      }
    )

    await publishTaskRunStartedEvent((session.user as any).id, 'analyze-plan-adherence', handle, {
      tags
    })

    return {
      success: true,
      taskId: handle.id,
      status: 'PENDING'
    }
  } catch (error) {
    console.error('Failed to trigger adherence analysis:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to start analysis'
    })
  }
})
