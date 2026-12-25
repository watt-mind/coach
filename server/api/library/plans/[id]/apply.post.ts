import { z } from 'zod/v3'
import { requireAuth } from '../../../../utils/auth-guard'
import { prisma } from '../../../../utils/db'
import { requireCoachAccessToAthlete } from '../../../../utils/coaching-auth'
import {
  getLibraryAccessContext,
  getReadableLibraryOwnerIds
} from '../../../../utils/library-access'
import { templateWeekday, templateWorkoutDate } from '../../../../utils/plans/template-dates'
import { assertTemplateHasWorkouts } from '../../../../utils/plans/template-content'
import { NOT_COMPLETED } from '../../../../utils/plan-logic'
import { hasNoDuration } from '../../../../utils/planned-workout-kind'
import {
  assertPlannedWorkoutCanBeCreated,
  createPlannedWorkoutForUser,
  deletePlannedWorkoutForUser
} from '../../../../utils/planned-workout-service'

const applyPlanSchema = z.object({
  startDate: z.string(),
  athleteId: z.string().optional(),
  replaceFutureWorkouts: z.boolean().optional()
})

function normalizeStartDate(value: unknown) {
  // YYYY-MM-DD, or an ISO timestamp from older callers (normalized to its UTC day).
  const match =
    typeof value === 'string'
      ? /^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(
          value
        )
      : null
  const day = new Date(match?.[1] ?? '')
  const raw = new Date(match?.[0] ?? '')
  // Date rolls 2026-02-30 over into March, so the calendar day has to round-trip.
  if (
    Number.isNaN(day.getTime()) ||
    Number.isNaN(raw.getTime()) ||
    day.toISOString().slice(0, 10) !== match![1]
  ) {
    throw createError({ statusCode: 400, message: 'Invalid start date.' })
  }
  return new Date(Date.UTC(raw.getUTCFullYear(), raw.getUTCMonth(), raw.getUTCDate()))
}

export default defineEventHandler(async (event) => {
  const coach = await requireAuth(event, ['coaching:write'])

  const planId = getRouterParam(event, 'id')
  if (!planId) {
    throw createError({ statusCode: 400, message: 'Plan ID is required.' })
  }

  const parsedBody = applyPlanSchema.safeParse(await readBody(event))
  if (!parsedBody.success) {
    throw createError({ statusCode: 400, message: 'Invalid request body.' })
  }
  const body = parsedBody.data
  const coachId = coach.id
  const targetUserId = body.athleteId || coachId

  if (targetUserId !== coachId) {
    await requireCoachAccessToAthlete(event, targetUserId, ['coaching:write'])
  }

  const context = getLibraryAccessContext((event.context?.session?.user || coach) as any)
  const readableOwnerIds = getReadableLibraryOwnerIds(
    context,
    context.isCoaching ? 'all' : 'athlete'
  )

  const template = await prisma.trainingPlan.findFirst({
    where: {
      id: planId,
      userId: { in: readableOwnerIds },
      isTemplate: true
    },
    include: {
      blocks: {
        orderBy: { order: 'asc' },
        include: {
          weeks: {
            orderBy: { weekNumber: 'asc' },
            include: {
              workouts: {
                orderBy: [{ weekIndex: 'asc' }, { dayIndex: 'asc' }]
              }
            }
          }
        }
      }
    }
  })

  if (!template) {
    throw createError({ statusCode: 404, message: 'Template not found.' })
  }

  const startDate = normalizeStartDate(body.startDate)
  assertTemplateHasWorkouts(template)
  let deletedCount = 0
  let createdCount = 0

  const newWorkouts = []
  for (const block of template.blocks) {
    let weeksBefore = 0
    for (const candidate of template.blocks) {
      if (candidate.order < block.order) weeksBefore += candidate.durationWeeks
    }

    const blockStartDate = new Date(startDate)
    blockStartDate.setUTCDate(blockStartDate.getUTCDate() + weeksBefore * 7)

    for (const week of block.weeks) {
      const weekStartDate = new Date(blockStartDate)
      weekStartDate.setUTCDate(weekStartDate.getUTCDate() + (week.weekNumber - 1) * 7)

      for (const workout of week.workouts) {
        const workoutDate = templateWorkoutDate(weekStartDate, templateWeekday(workout))

        newWorkouts.push({
          week: weeksBefore + week.weekNumber,
          data: {
            date: workoutDate.toISOString(),
            startTime: workout.startTime,
            title: workout.title,
            description: workout.description || '',
            type: workout.type || 'Ride',
            category: workout.category || 'Workout',
            durationSec: workout.durationSec || 0,
            tss: workout.tss,
            workIntensity: workout.workIntensity,
            structuredWorkout: workout.structuredWorkout || undefined,
            fuelingStrategy: workout.fuelingStrategy || undefined
          }
        })
      }
    }
  }

  // Nothing may be deleted for a template that cannot be scheduled in full.
  for (const { week, data } of newWorkouts) {
    try {
      await assertPlannedWorkoutCanBeCreated(targetUserId, data)
    } catch (error: any) {
      throw createError({
        statusCode: 422,
        message: `The plan was not applied. "${data.title}" in week ${week} cannot be scheduled: ${error.message}`
      })
    }
  }

  if (body.replaceFutureWorkouts) {
    const replaceable = { userId: targetUserId, date: { gte: startDate }, ...NOT_COMPLETED }
    const futureWorkouts = await prisma.plannedWorkout.findMany({
      where: replaceable,
      select: { id: true }
    })

    for (const workout of futureWorkouts) {
      // Every removal waits on Intervals.icu, so a workout can be completed or moved meanwhile.
      const isOpen = await prisma.plannedWorkout.count({
        where: { ...replaceable, id: workout.id }
      })
      if (!isOpen) continue
      await deletePlannedWorkoutForUser(targetUserId, workout.id)
      deletedCount += 1
    }
  }

  for (const { data } of newWorkouts) {
    await createPlannedWorkoutForUser(targetUserId, data, {
      publish: !hasNoDuration(data),
      keepTss: true
    })
    createdCount += 1
  }

  return {
    success: true,
    deletedCount,
    createdCount,
    targetUserId
  }
})
