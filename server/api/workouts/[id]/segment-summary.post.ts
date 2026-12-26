import { z } from 'zod/v3'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { attachStreamToWorkout } from '../../../utils/repositories/workoutStreamRepository'
import { calculateSegmentMetricsFromStreams } from '../../../utils/analytics/segment-summary'

const segmentSummarySchema = z
  .object({
    startIndex: z.number().int().nonnegative().optional(),
    endIndex: z.number().int().nonnegative().optional(),
    startTime: z.number().finite().nonnegative().optional(),
    endTime: z.number().finite().nonnegative().optional()
  })
  .refine(
    (value) =>
      (value.startIndex !== undefined && value.endIndex !== undefined) ||
      (value.startTime !== undefined && value.endTime !== undefined),
    {
      message: 'Provide either startIndex/endIndex or startTime/endTime'
    }
  )

function findIndexAtOrAfter(values: number[], target: number) {
  const index = values.findIndex((value) => value >= target)
  return index === -1 ? values.length - 1 : index
}

function findIndexAtOrBefore(values: number[], target: number) {
  for (let index = values.length - 1; index >= 0; index--) {
    const value = values[index]
    if (value !== undefined && value <= target) return index
  }
  return 0
}

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const workoutId = getRouterParam(event, 'id')
  if (!workoutId) {
    throw createError({
      statusCode: 400,
      message: 'Workout ID is required'
    })
  }

  const body = await readValidatedBody(event, segmentSummarySchema.parse)

  const workoutRecord = await prisma.workout.findFirst({
    where: {
      id: workoutId,
      userId: (session.user as any).id
    }
  })

  if (!workoutRecord) {
    throw createError({
      statusCode: 404,
      message: 'Workout not found'
    })
  }

  const workout = await attachStreamToWorkout(workoutRecord)

  const streams = workout.streams as any
  const time = Array.isArray(streams?.time) ? (streams.time as number[]) : []
  if (time.length === 0) {
    throw createError({
      statusCode: 404,
      message: 'Workout streams unavailable'
    })
  }

  let startIndex = body.startIndex
  let endIndex = body.endIndex

  let window: { startTime: number; endTime: number } | undefined

  if (startIndex === undefined || endIndex === undefined) {
    window = {
      startTime: Math.min(body.startTime!, body.endTime!),
      endTime: Math.max(body.startTime!, body.endTime!)
    }
    startIndex = findIndexAtOrAfter(time, window.startTime)
    endIndex = findIndexAtOrBefore(time, window.endTime)
  }

  if (startIndex > endIndex) {
    ;[startIndex, endIndex] = [endIndex, startIndex]
  }

  if (startIndex === endIndex) {
    throw createError({
      statusCode: 400,
      message: 'Selected segment is too short'
    })
  }

  return calculateSegmentMetricsFromStreams(
    {
      time,
      distance: Array.isArray(streams.distance) ? streams.distance : undefined,
      watts: Array.isArray(streams.watts) ? streams.watts : undefined,
      heartrate: Array.isArray(streams.heartrate) ? streams.heartrate : undefined,
      cadence: Array.isArray(streams.cadence) ? streams.cadence : undefined,
      altitude: Array.isArray(streams.altitude) ? streams.altitude : undefined
    },
    startIndex,
    endIndex,
    window
  )
})
