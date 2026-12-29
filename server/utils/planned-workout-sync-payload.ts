import { prisma } from './db'
import {
  cleanIntervalsDescription,
  isIntervalsEventId,
  normalizeIntervalsSportType
} from './intervals'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { hasRenderableStructure } from './structured-workout-persistence'
import { serializeCanonicalForIntervals } from './canonical-workout-serializer'
import { buildExportOptionsFromPlannedWorkout } from './workout-export-settings'

export async function buildWorkoutDoc(userId: string, workout: any, body: any) {
  const structuredWorkout = body?.structuredWorkout ?? workout?.structuredWorkout
  // Without steps there is nothing to send, so only the event itself is synced.
  if (!hasRenderableStructure(structuredWorkout)) return ''

  const intervalsType = normalizeIntervalsSportType(body?.type || workout?.type || 'Ride')
  const sportSettings = await sportSettingsRepository.getForActivityType(userId, intervalsType)

  return serializeCanonicalForIntervals({
    ...buildExportOptionsFromPlannedWorkout(
      {
        title: body?.title || workout?.title || 'Workout',
        description: body?.description ?? workout?.description ?? '',
        type: intervalsType,
        structuredWorkout,
        lastGenerationSettingsSnapshot: workout?.lastGenerationSettingsSnapshot,
        createdFromSettingsSnapshot: workout?.createdFromSettingsSnapshot,
        user: {
          ftp: (await prisma.user.findUnique({ where: { id: userId }, select: { ftp: true } }))?.ftp
        }
      },
      sportSettings
    ),
    structure: structuredWorkout
  })
}

/** The category to send again for an imported event, so that a race there stays one. */
export function importedCategory(workout: {
  externalId?: string | null
  category?: string | null
}): string | undefined {
  return isIntervalsEventId(workout.externalId) ? (workout.category ?? undefined) : undefined
}

/**
 * 0 when the event still has the distance of the session before, as after a change of sport, which
 * leaving it out would keep. With steps, Intervals.icu works the distance out itself.
 */
function removedDistance(workout: any): 0 | undefined {
  const isLeft = Number(workout.rawJson?.distance) > 0
  return isLeft && !hasRenderableStructure(workout.structuredWorkout) ? 0 : undefined
}

/** Everything Intervals.icu shows of a planned workout. `body` is an edit that comes first. */
export async function buildIntervalsSyncPayload(userId: string, workout: any, body: any = {}) {
  return {
    id: workout.id,
    externalId: workout.externalId,
    date: workout.date,
    startTime: workout.startTime,
    title: workout.title,
    description: cleanIntervalsDescription(workout.description || ''),
    type: workout.type,
    category: importedCategory(workout),
    durationSec: workout.durationSec,
    distanceMeters: workout.distanceMeters || removedDistance(workout),
    tss: workout.tss,
    workout_doc: await buildWorkoutDoc(userId, workout, body),
    managedBy: workout.managedBy
  }
}
