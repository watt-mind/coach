import { withPlanOfLeg } from '../../../utils/plan-leg'
import { defineEventHandler, createError, getRouterParam, getQuery } from 'h3'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { attachStreamToWorkout } from '../../../utils/repositories/workoutStreamRepository'
import { sportSettingsRepository } from '../../../utils/repositories/sportSettingsRepository'
import { findShownFtp } from '../../../utils/workout-ftp'
import { analyzeWorkoutIntervals } from '../../../utils/workout-interval-analysis'
import { resolveIntervalRefs } from '../../../utils/workout-analysis-facts'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Get workout intervals',
    description:
      'Detects and analyzes intervals within a workout based on power, pace, or heart rate.',
    inputSchema: [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' }
      },
      {
        name: 'includeSeries',
        in: 'query',
        schema: { type: 'boolean', default: true },
        description:
          'Include full W prime balance and efficiency factor series alongside the chart samples.'
      },
      { name: 'debug', in: 'query', required: false, schema: { type: 'boolean' } }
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
                recovery: { type: 'object', nullable: true },
                advanced: { type: 'object' },
                chartData: { type: 'object' },
                audit: { type: 'object', nullable: true },
                message: { type: 'string', nullable: true }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      404: { description: 'Workout not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.email) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const workoutId = getRouterParam(event, 'id')
  const query = getQuery(event)
  const isDebug = query.debug === 'true' || query.debug === true

  if (!workoutId) {
    throw createError({
      statusCode: 400,
      message: 'Workout ID is required'
    })
  }

  // Get user with integration profile settings if needed
  const user = await prisma.user.findUnique({
    where: { email: session.user.email },
    select: {
      id: true,
      ftp: true,
      maxHr: true,
      lthr: true,
      email: true
    }
  })

  if (!user) {
    throw createError({
      statusCode: 404,
      message: 'User not found'
    })
  }

  const workoutRecord = await prisma.workout.findFirst({
    where: {
      id: workoutId,
      userId: user.id
    },
    select: {
      id: true,
      userId: true,
      type: true,
      source: true,
      date: true,
      ftp: true,
      maxHr: true,
      averageHr: true,
      averageWatts: true,
      normalizedPower: true,
      durationSec: true,
      decoupling: true,
      wPrime: true,
      rawJson: true,
      plannedWorkout: {
        select: {
          id: true,
          title: true,
          type: true,
          durationSec: true,
          tss: true,
          structuredWorkout: true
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

  const [workout, sportSettings] = await Promise.all([
    attachStreamToWorkout((await withPlanOfLeg(workoutRecord)).workout, {
      series: ['time', 'watts', 'heartrate', 'cadence', 'velocity', 'extrasMeta']
    }),
    sportSettingsRepository.getForActivityType(user.id, workoutRecord.type || '')
  ])

  const { ftp } = resolveIntervalRefs(workout, sportSettings, user)
  const shownFtp = await findShownFtp(user.id, workoutRecord, ftp)

  const analysis = analyzeWorkoutIntervals(workout, sportSettings, user, { shownFtp, isDebug })
  if (query.includeSeries !== 'false' || !analysis.advanced) return analysis
  const { wPrime, efDecay } = analysis.advanced
  return {
    ...analysis,
    advanced: {
      ...analysis.advanced,
      wPrime: wPrime && { ...wPrime, wPrimeBalance: undefined },
      efDecay: efDecay && { ...efDecay, efStream: undefined }
    }
  }
})
