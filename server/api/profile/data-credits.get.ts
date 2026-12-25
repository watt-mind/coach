import { requireAuth } from '../../utils/auth-guard'
import { getEffectiveUserId } from '../../utils/coaching'

defineRouteMeta({
  openAPI: {
    tags: ['Profile'],
    summary: 'Get data credits',
    description:
      "Tells which services and device makers have to be credited on views that combine the athlete's data.",
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: { garmin: { type: 'boolean' }, strava: { type: 'boolean' } }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  await requireAuth(event, ['profile:read'])
  const userId = await getEffectiveUserId(event)

  // Check indexed source lookups first; fall back to deviceName scan only when needed.
  const [garminWorkout, wellness, stravaWorkout] = await Promise.all([
    prisma.workout.findFirst({
      where: { userId, source: 'garmin' },
      select: { id: true }
    }),
    prisma.wellness.findFirst({ where: { userId, lastSource: 'garmin' }, select: { id: true } }),
    prisma.workout.findFirst({ where: { userId, source: 'strava' }, select: { id: true } })
  ])

  const garminDeviceWorkout =
    garminWorkout || wellness
      ? null
      : await prisma.workout.findFirst({
          where: {
            userId,
            deviceName: { contains: 'garmin', mode: 'insensitive' }
          },
          select: { id: true }
        })

  return {
    garmin: Boolean(garminWorkout || wellness || garminDeviceWorkout),
    strava: Boolean(stravaWorkout)
  }
})
