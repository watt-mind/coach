import { defineEventHandler, createError, getRouterParam } from 'h3'
import { requireAuth } from '../../../utils/auth-guard'
import { prisma } from '../../../utils/db'
import { attachStreamToWorkout } from '../../../utils/repositories/workoutStreamRepository'
import { computePowerCurveWindows } from '../../../utils/power-curve'
import { findShownFtp } from '../../../utils/workout-ftp'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Get workout power curve',
    description: 'Calculates the power curve (peak power over durations) for a specific workout.',
    inputSchema: [
      {
        name: 'id',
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
                hasPowerData: { type: 'boolean' },
                powerCurve: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      duration: { type: 'integer' },
                      durationLabel: { type: 'string' },
                      power: { type: 'number' }
                    }
                  }
                },
                summary: {
                  type: 'object',
                  properties: {
                    peak5s: { type: 'number' },
                    peak20min: { type: 'number' },
                    estimatedFTP: { type: 'number', nullable: true }
                  }
                },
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
  const user = await requireAuth(event, ['workout:read'])

  const workoutId = getRouterParam(event, 'id')
  if (!workoutId) {
    throw createError({
      statusCode: 400,
      message: 'Workout ID is required'
    })
  }

  const workoutRecord = await prisma.workout.findFirst({
    select: { id: true, date: true, type: true, source: true, ftp: true },
    where: {
      id: workoutId,
      userId: user.id
    }
  })

  if (!workoutRecord) {
    throw createError({
      statusCode: 404,
      message: 'Workout not found'
    })
  }

  const workout = await attachStreamToWorkout(workoutRecord, { series: ['time', 'watts'] })

  // Check if workout has power data
  if (!workout.streams?.watts) {
    return {
      hasPowerData: false,
      message: 'No power data available for this workout'
    }
  }

  const powerData = workout.streams.watts as number[]
  const timeData = workout.streams.time as number[] | undefined

  if (!Array.isArray(powerData) || powerData.length === 0) {
    return {
      hasPowerData: false,
      message: 'Invalid power data format'
    }
  }

  const powerCurve = computePowerCurveWindows(powerData, timeData)

  // Calculate summary stats
  const peak5s = powerCurve.find((p) => p.duration === 5)?.power || 0
  const peak1min = powerCurve.find((p) => p.duration === 60)?.power || 0
  const peak5min = powerCurve.find((p) => p.duration === 300)?.power || 0
  const peak20min = powerCurve.find((p) => p.duration === 1200)?.power || 0

  // Estimate FTP from 20min power (typically 95% of 20min power)
  const estimatedFTP = peak20min > 0 ? Math.round(peak20min * 0.95) : null

  return {
    hasPowerData: true,
    powerCurve,
    summary: {
      peak5s,
      peak1min,
      peak5min,
      peak20min,
      estimatedFTP,
      currentFTP: await findShownFtp(user.id, workoutRecord, workout.ftp || user.ftp)
    }
  }
})
