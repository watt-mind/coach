import { z } from 'zod/v3'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { attachStreamToWorkout } from '../../../utils/repositories/workoutStreamRepository'
import {
  calculateSegmentMetricsFromStreams,
  findWindowIndices
} from '../../../utils/analytics/segment-summary'
import { toCanonicalCadenceStream } from '../../../../shared/cadence'
import { measuredAltitude } from '../../../../shared/altitude-gaps'

const segmentSummarySchema = z
  .object({
    startIndex: z.number().int().nonnegative().optional(),
    endIndex: z.number().int().nonnegative().optional(),
    // The first sample covers the time before it, so a peak can start just before 0
    startTime: z.number().finite().optional(),
    endTime: z.number().finite().nonnegative().optional(),
    /** For a peak effort, which counts a pause as 0 W. */
    pausesAsZero: z.boolean().optional()
  })
  .refine(
    (value) =>
      (value.startIndex !== undefined && value.endIndex !== undefined) ||
      (value.startTime !== undefined && value.endTime !== undefined),
    {
      message: 'Provide either startIndex/endIndex or startTime/endTime'
    }
  )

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
  const tooShort = () => createError({ statusCode: 400, message: 'Selected segment is too short' })

  if (startIndex === undefined || endIndex === undefined) {
    window = {
      startTime: Math.min(body.startTime!, body.endTime!),
      endTime: Math.max(body.startTime!, body.endTime!)
    }
    // A time window can be measured between two samples
    const found = findWindowIndices(time, window)
    if (!found) throw tooShort()
    startIndex = found.startIdx
    endIndex = found.endIdx
  } else {
    if (startIndex > endIndex) [startIndex, endIndex] = [endIndex, startIndex]
    if (startIndex === endIndex) throw tooShort()
  }

  return calculateSegmentMetricsFromStreams(
    {
      time,
      distance: Array.isArray(streams.distance) ? streams.distance : undefined,
      watts: Array.isArray(streams.watts) ? streams.watts : undefined,
      heartrate: Array.isArray(streams.heartrate) ? streams.heartrate : undefined,
      // Converted as a whole stream, like in the explorer
      cadence: Array.isArray(streams.cadence)
        ? toCanonicalCadenceStream(streams.cadence as number[], workoutRecord.type)
        : undefined,
      altitude: measuredAltitude(streams.altitude),
      extrasMeta: streams.extrasMeta
    },
    startIndex,
    endIndex,
    window,
    { pausesAsZero: body.pausesAsZero }
  )
})
