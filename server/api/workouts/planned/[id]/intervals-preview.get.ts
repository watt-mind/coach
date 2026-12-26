import { prisma } from '../../../../utils/db'
import { sportSettingsRepository } from '../../../../utils/repositories/sportSettingsRepository'
import { getServerSession } from '../../../../utils/session'
import { hasRenderableStructure } from '../../../../utils/structured-workout-persistence'
import { serializeCanonicalForIntervals } from '../../../../utils/canonical-workout-serializer'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, message: 'Workout ID is required' })
  }

  const userId = (session.user as any).id

  const workout = await prisma.plannedWorkout.findUnique({
    where: { id },
    include: {
      user: {
        select: { ftp: true }
      }
    }
  })

  if (!workout) {
    throw createError({ statusCode: 404, message: 'Planned workout not found' })
  }
  if (workout.userId !== userId) {
    throw createError({ statusCode: 403, message: 'Access denied' })
  }
  if (!hasRenderableStructure(workout.structuredWorkout)) {
    return {
      intervalsDescription: '',
      hasStructure: false,
      structureRevision: workout.structureRevision
    }
  }

  const sportSettings = await sportSettingsRepository.getForActivityType(userId, workout.type || '')
  const intervalsDescription = serializeCanonicalForIntervals({
    title: workout.title,
    description: workout.description || '',
    type: workout.type,
    structure: workout.structuredWorkout,
    zoneProfileSnapshot: (workout.structuredWorkout as any)?.zoneProfileSnapshot,
    workout,
    liveSportSettings: sportSettings,
    liveUserFtp: workout.user?.ftp,
    // The other uses show the text for Intervals.icu, which reads no bpm.
    exactTargets: getQuery(event).for === 'editor'
  })
  return {
    intervalsDescription,
    hasStructure: true,
    structureRevision: workout.structureRevision
  }
})
