import { Prisma } from '@prisma/client'
import { adaptStructuredWorkout } from '../../../shared/structured-workout-contract'
import { buildTemplateStructureWriteData } from '../canonical-planned-workout-write'
import { plannedStepsHash } from '../outdated-adherence'
import { sportSettingsRepository } from '../repositories/sportSettingsRepository'

export type ArchitectWorkout = {
  title: string
  description?: string | null
  type: string | null
  durationSec: number | null
  tss: number | null
  category: string | null
  structuredWorkout?: any
}

/** An empty value and none are the same: the editor sends 0 and no text for a missing one. */
const isSameValue = (a: unknown, b: unknown) => (a || null) === (b || null)

const hasSameSteps = (stored: unknown, sent: unknown) =>
  Boolean(stored) &&
  plannedStepsHash(adaptStructuredWorkout(stored, { source: 'TEMPLATE' })) ===
    plannedStepsHash(sent)

/**
 * What a save of the plan editor writes to a workout, new or `stored`. The editor sends every
 * workout, so steps that are as stored stay untouched: a new revision would cancel their pending
 * update for Intervals.icu.
 */
export function architectWorkoutWrite(
  sent: ArchitectWorkout,
  stored: any,
  profiles: any[]
): {
  fields: Omit<ArchitectWorkout, 'structuredWorkout'> & Record<string, any>
  structureChanged: boolean
} {
  const { title, description, type, durationSec, tss, category, structuredWorkout } = sent
  const fields = { title, description, type, durationSec, tss, category }

  if (!structuredWorkout) {
    // An explicit null clears the saved prescription; an omitted structure keeps it
    const clears = structuredWorkout === null && Boolean(stored?.structuredWorkout)
    if (!clears) return { fields, structureChanged: false }
    return {
      fields: {
        ...fields,
        structuredWorkout: Prisma.JsonNull,
        structureHash: null,
        distanceMeters: null,
        workIntensity: null
      },
      structureChanged: true
    }
  }

  const write = buildTemplateStructureWriteData({
    structure: structuredWorkout,
    sportSettings: sportSettingsRepository.forActivityType(profiles, type || ''),
    preservePlannedDuration: durationSec,
    workoutType: type
  })
  if (!write) return { fields, structureChanged: false }
  const data: Record<string, any> = { ...write.data }
  // A TSS the coach entered stands over the structure's estimate. The editor sends 0 for a session
  // that has none yet.
  if ((tss ?? 0) > 0) data.tss = tss

  if (hasSameSteps(stored?.structuredWorkout, structuredWorkout)) {
    const isSameSession =
      isSameValue(stored.type, type) && isSameValue(stored.durationSec, durationSec)
    return {
      fields: {
        ...fields,
        tss: data.tss,
        ...(isSameSession
          ? {}
          : {
              durationSec: data.durationSec,
              distanceMeters: data.distanceMeters,
              workIntensity: data.workIntensity
            })
      },
      structureChanged: false
    }
  }
  if (stored?.syncStatus === 'PENDING') {
    delete data.syncStatus
    delete data.syncError
  }
  return { fields: { ...fields, ...data }, structureChanged: true }
}

const COMPARED_FIELDS = [
  'title',
  'description',
  'type',
  'category',
  'durationSec',
  'distanceMeters',
  'tss',
  'workIntensity'
]

/** The part of these fields that differs from the stored workout, steps included. */
export function changedSessionFields(stored: any, fields: Record<string, any>) {
  const changed: Record<string, any> = {}
  for (const key of COMPARED_FIELDS) {
    if (fields[key] !== undefined && !isSameValue(fields[key], stored[key])) {
      changed[key] = fields[key]
    }
  }
  // Only written when it changed
  if (fields.structuredWorkout !== undefined) {
    changed.structuredWorkout =
      fields.structuredWorkout === Prisma.JsonNull ? null : fields.structuredWorkout
  }
  return changed
}
