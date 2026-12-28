import { applyMeasurementCorrections } from '../../utils/services/bodyMeasurementService'
import { readinessOutOf } from '../../../shared/readiness'
import { getReadinessScale } from '../../utils/readiness-scale'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import { nutritionRepository } from '../../utils/repositories/nutritionRepository'
import { attachStreamToWorkout } from '../../utils/repositories/workoutStreamRepository'
import { toSleepHours } from '../../utils/wellness'
import { resolveShareTokenAccessMode } from '../../utils/public-plans'
import {
  sanitizeSharedNutrition,
  sanitizeSharedPlannedWorkout,
  sanitizeSharedWellness,
  sanitizeSharedReport,
  sanitizeSharedTrainingPlan,
  sanitizeSharedWorkout
} from '../../utils/share-response'
import { weekFocus } from '../../../app/utils/week-focus'
import { planWeekday } from '../../utils/plans/template-dates'

defineRouteMeta({
  openAPI: {
    tags: ['Public'],
    summary: 'Get shared resource',
    description: 'Returns details of a shared resource via token.',
    inputSchema: [
      {
        name: 'token',
        in: 'path',
        required: true,
        schema: { type: 'string' }
      }
    ],
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                resourceType: { type: 'string' },
                data: { type: 'object' },
                user: {
                  type: 'object',
                  properties: {
                    name: { type: 'string', nullable: true },
                    image: { type: 'string', nullable: true }
                  }
                }
              }
            }
          }
        }
      },
      404: { description: 'Share link not found or expired' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')

  if (!token) {
    throw createError({
      statusCode: 400,
      message: 'Share token is required'
    })
  }

  const shareToken = await prisma.shareToken.findUnique({
    where: { token },
    include: {
      user: {
        select: {
          name: true,
          image: true,
          weightUnits: true,
          distanceUnits: true,
          deactivatedAt: true
        }
      }
    }
  })

  if (!shareToken || shareToken.user?.deactivatedAt) {
    throw createError({
      statusCode: 404,
      message: 'Share link not found'
    })
  }

  // Check expiration
  if (shareToken.expiresAt && new Date() > shareToken.expiresAt) {
    throw createError({
      statusCode: 410,
      message: 'Share link has expired'
    })
  }

  // Limited plan links are served by /api/public/plans/access/[token].
  if (
    shareToken.resourceType === 'TRAINING_PLAN' &&
    resolveShareTokenAccessMode(shareToken.accessMode) !== 'FULL'
  ) {
    throw createError({
      statusCode: 404,
      message: 'Share link not found'
    })
  }

  let data: any = null

  if (shareToken.resourceType === 'REPORT') {
    const report = await prisma.report.findUnique({
      where: { id: shareToken.resourceId }
    })
    data = report ? sanitizeSharedReport(report) : null
  } else if (shareToken.resourceType === 'WORKOUT') {
    const workoutRecord = await workoutRepository.getById(shareToken.resourceId, shareToken.userId)
    data = workoutRecord
      ? sanitizeSharedWorkout(await attachStreamToWorkout(workoutRecord, { fields: [] }))
      : null
  } else if (shareToken.resourceType === 'NUTRITION') {
    const nutrition = await nutritionRepository.getByIdInternal(shareToken.resourceId)
    data = nutrition ? sanitizeSharedNutrition(nutrition) : null
  } else if (shareToken.resourceType === 'ATHLETE_PROFILE') {
    const profile = await prisma.report.findUnique({
      where: { id: shareToken.resourceId }
    })
    data = profile ? sanitizeSharedReport(profile) : null
  } else if (shareToken.resourceType === 'PLANNED_WORKOUT') {
    const plannedWorkout = await prisma.plannedWorkout.findUnique({
      where: { id: shareToken.resourceId },
      include: {
        trainingWeek: {
          select: {
            weekNumber: true,
            focus: true,
            focusKey: true,
            focusLabel: true,
            block: {
              select: {
                name: true,
                primaryFocus: true,
                plan: { select: { goal: { select: { title: true } } } }
              }
            }
          }
        }
      }
    })
    const week = plannedWorkout?.trainingWeek
    if (week) week.focus = weekFocus(week)
    data = plannedWorkout
      ? sanitizeSharedPlannedWorkout(plannedWorkout, shareToken.accessMode)
      : null
  } else if (shareToken.resourceType === 'TRAINING_PLAN') {
    const plan = await prisma.trainingPlan.findUnique({
      where: { id: shareToken.resourceId },
      include: {
        goal: true,
        blocks: {
          orderBy: { order: 'asc' },
          include: {
            weeks: {
              orderBy: { weekNumber: 'asc' },
              include: {
                workouts: {
                  orderBy: { date: 'asc' }
                }
              }
            }
          }
        }
      }
    })

    if (plan?.blocks) {
      const workoutIds: string[] = []

      plan.blocks.forEach((block: any) => {
        block.weeks.forEach((week: any) => {
          week.workouts.forEach((workout: any) => {
            workoutIds.push(workout.id)
          })
        })
      })

      const existingTokens = await prisma.shareToken.findMany({
        where: {
          resourceType: 'PLANNED_WORKOUT',
          resourceId: { in: workoutIds },
          userId: shareToken.userId,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
        }
      })

      const tokenMap = new Map(existingTokens.map((t) => [t.resourceId, t.token]))

      plan.blocks.forEach((block: any) => {
        block.weeks.forEach((week: any) => {
          // Library templates are edited through `focus`.
          if (!plan.isTemplate) week.focus = weekFocus(week)
          week.workouts.forEach((workout: any) => {
            const token = tokenMap.get(workout.id)
            workout.shareToken = token ? { token } : null
            if (plan.isTemplate === false) workout.dayIndex = planWeekday(plan, workout)
          })
        })
      })
    }

    data = plan ? sanitizeSharedTrainingPlan(plan) : null
  } else if (shareToken.resourceType === 'WELLNESS') {
    const wellness = await prisma.wellness.findUnique({
      where: { id: shareToken.resourceId }
    })
    const [shown] = wellness ? await applyMeasurementCorrections(wellness.userId, [wellness]) : []
    data = shown ? sanitizeSharedWellness(shown) : null
    // Some providers send sleepSecs only
    const sleepHours = shown && toSleepHours(shown.sleepHours, shown.sleepSecs)
    if (data && sleepHours != null) data.sleepHours = sleepHours
    if (data && wellness?.readiness != null) {
      const readinessScale = await getReadinessScale(wellness.userId)
      data.readinessOutOf = readinessOutOf(wellness.readiness, { ...wellness, readinessScale })
    }
  }

  if (!data) {
    throw createError({
      statusCode: 404,
      message: 'Shared resource no longer exists'
    })
  }

  const publicUser = shareToken.user
    ? {
        name: shareToken.user.name,
        image: shareToken.user.image,
        weightUnits: shareToken.user.weightUnits,
        distanceUnits: shareToken.user.distanceUnits
      }
    : shareToken.user

  return {
    resourceType: shareToken.resourceType,
    data,
    user: publicUser
  }
})
