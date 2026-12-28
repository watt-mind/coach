import { defineEventHandler, createError, getRouterParam } from 'h3'
import { prisma } from '../../../../utils/db'
import { attachStreamToWorkout } from '../../../../utils/repositories/workoutStreamRepository'
import { computePowerCurveWindows } from '../../../../utils/power-curve'
import { findShownFtp } from '../../../../utils/workout-ftp'

defineRouteMeta({
  openAPI: {
    tags: ['Public'],
    summary: 'Get public power curve',
    description: 'Calculates the power curve for a publicly shared workout.',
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
                hasPowerData: { type: 'boolean' },
                powerCurve: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      duration: { type: 'integer' },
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
                }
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
      user: {
        select: {
          ftp: true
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

  const workout = await attachStreamToWorkout(workoutRecord)

  const streams = workout.streams
  if (!streams?.watts) {
    return {
      hasPowerData: false,
      message: 'No power data available for this workout'
    }
  }

  const powerData = streams.watts as number[]
  const timeData = streams.time as number[] | undefined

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
      currentFTP: await findShownFtp(
        workoutRecord.userId,
        workoutRecord,
        workout.ftp || (workout as any).user?.ftp
      )
    }
  }
})
