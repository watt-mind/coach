import { defineEventHandler, createError, getRouterParam, setResponseHeader } from 'h3'
import { getServerSession } from '../../../../utils/session'
import { prisma } from '../../../../utils/db'
import { attachStreamToWorkout } from '../../../../utils/repositories/workoutStreamRepository'
import { measuredPower } from '../../../../../shared/power-gaps'
import { measuredAltitude } from '../../../../../shared/altitude-gaps'
import { generateGPX, getGpxStartTime } from '../../../../utils/gpx-export'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.email) {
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

  const workoutRecord = await prisma.workout.findFirst({
    select: { id: true, title: true, date: true, manuallyEditedFields: true },
    where: {
      id: workoutId,
      user: { email: session.user.email }
    }
  })

  if (!workoutRecord) {
    throw createError({
      statusCode: 404,
      message: 'Workout not found'
    })
  }

  const workout = await attachStreamToWorkout(workoutRecord, { fields: ['altitude', 'extrasMeta'] })

  if (!workout.streams) {
    throw createError({
      statusCode: 400,
      message: 'No location data available for this workout'
    })
  }

  const streams = workout.streams as any
  const latlngs = streams.latlng || []
  const time = streams.time || []

  if (!latlngs.length) {
    throw createError({
      statusCode: 400,
      message: 'No GPS coordinates found for this workout'
    })
  }

  try {
    const gpxContent = generateGPX(
      workout.title || 'Workout',
      getGpxStartTime(workout.date, streams.extrasMeta?.recordsStart, workout.manuallyEditedFields),
      latlngs,
      time,
      measuredAltitude(streams.altitude),
      streams.heartrate,
      measuredPower(streams),
      streams.extrasMeta?.gpsSampleIndices
    )

    const title = workout.title || 'workout'
    const suffix = `_${workout.id.slice(0, 8)}.gpx`
    const fallback = title.replace(/\W/g, '_') + suffix
    const filename = title.replace(/[^\p{L}\p{M}\p{N}_]/gu, '_') + suffix

    setResponseHeader(event, 'Content-Type', 'application/gpx+xml')
    setResponseHeader(
      event,
      'Content-Disposition',
      `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`
    )

    return gpxContent
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    console.error('Failed to generate GPX file:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to generate GPX file'
    })
  }
})
