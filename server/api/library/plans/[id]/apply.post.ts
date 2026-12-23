import { z } from 'zod/v3'
import { requireAuth } from '../../../../utils/auth-guard'
import { prisma } from '../../../../utils/db'
import { requireCoachAccessToAthlete } from '../../../../utils/coaching-auth'
import {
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

  const template = await prisma.trainingPlan.findFirst({
    where: {
      id: planId,
      userId: coachId,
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
  let deletedCount = 0
  let createdCount = 0

  if (body.replaceFutureWorkouts) {
    const futureWorkouts = await prisma.plannedWorkout.findMany({
      where: {
        userId: targetUserId,
        completed: false,
        date: { gte: startDate }
      },
      select: { id: true }
    })

    for (const workout of futureWorkouts) {
      await deletePlannedWorkoutForUser(targetUserId, workout.id)
      deletedCount += 1
    }
  }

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
        const dayOffset =
          workout.dayIndex !== null && workout.dayIndex !== undefined
            ? workout.dayIndex
            : (() => {
                const jsDay = new Date(workout.date).getUTCDay()
                return jsDay === 0 ? 6 : jsDay - 1
              })()

        const workoutDate = new Date(weekStartDate)
        workoutDate.setUTCDate(workoutDate.getUTCDate() + dayOffset)

        await createPlannedWorkoutForUser(targetUserId, {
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
        })
        createdCount += 1
      }
    }
  }

  return {
    success: true,
    deletedCount,
    createdCount,
    targetUserId
  }
})
