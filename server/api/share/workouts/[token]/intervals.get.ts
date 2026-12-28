import { withPlanOfLeg } from '../../../../utils/plan-leg'
import { defineEventHandler, createError, getRouterParam } from 'h3'
import { prisma } from '../../../../utils/db'
import { attachStreamToWorkout } from '../../../../utils/repositories/workoutStreamRepository'
import { sportSettingsRepository } from '../../../../utils/repositories/sportSettingsRepository'
import { findShownFtp } from '../../../../utils/workout-ftp'
import { analyzeWorkoutIntervals } from '../../../../utils/workout-interval-analysis'
import { resolveIntervalRefs } from '../../../../utils/workout-analysis-facts'

defineRouteMeta({
  openAPI: {
    tags: ['Public'],
    summary: 'Get public workout intervals',
    description: 'Detects and analyzes intervals for a publicly shared workout.',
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
                hasData: { type: 'boolean' },
                detectionMetric: { type: 'string', nullable: true },
                intervals: { type: 'array' },
                peaks: { type: 'object' },
                advanced: { type: 'object' }
              }
            }
          }
        }
      },
      404: { description: 'Workout not found or link invalid' }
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

  // Find the share token
  const shareToken = await prisma.shareToken.findUnique({
    where: { token },
    include: {
      user: {
        select: { deactivatedAt: true }
      }
    }
  })

  if (!shareToken || shareToken.resourceType !== 'WORKOUT' || shareToken.user?.deactivatedAt) {
    throw createError({
      statusCode: 404,
      message: 'Workout not found or link is invalid'
    })
  }

  // Check for expiration
  if (shareToken.expiresAt && new Date() > new Date(shareToken.expiresAt)) {
    throw createError({
      statusCode: 404,
      message: 'Share link has expired'
    })
  }

  // Get workout with streams by ID
  const workoutRecord = await (prisma as any).workout.findUnique({
    where: {
      id: shareToken.resourceId
    },
    include: {
      // Only to choose between the laps and the detected intervals. It is not returned.
      plannedWorkout: { select: { id: true, title: true, type: true, structuredWorkout: true } },
      user: {
        select: {
          id: true,
          ftp: true,
          maxHr: true,
          lthr: true
        }
      }
    }
  })

  if (!workoutRecord) {
    throw createError({
      statusCode: 404,
      message: 'Workout not found'
    })
  }

  // The link has no session user. The thresholds are those of the workout's owner, never of whoever
  // views it, and they stay here (see share-response-sanitize.test.ts).
  const ownerId = workoutRecord.userId || workoutRecord.user?.id
  const [workout, sportSettings] = await Promise.all([
    attachStreamToWorkout((await withPlanOfLeg(workoutRecord as any)).workout as any),
    ownerId ? sportSettingsRepository.getForActivityType(ownerId, workoutRecord.type || '') : null
  ])

  const owner = workoutRecord.user ?? {}
  const { ftp } = resolveIntervalRefs(workout, sportSettings, owner)
  const shownFtp = await findShownFtp(ownerId, workoutRecord, ftp)

  const { audit: _audit, ...analysis } = analyzeWorkoutIntervals(workout, sportSettings, owner, {
    shownFtp,
    isShared: true
  })
  return {
    ...analysis,
    // The texts of the laps and of the plan are the athlete's own
    intervals: analysis.intervals.map(
      ({ label: _label, planned_step_id: _stepId, ambiguity_note: _note, ...interval }) => interval
    )
  }
})
