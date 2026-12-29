import { createError } from 'h3'
import { isDeepStrictEqual } from 'node:util'
import { prisma } from './db'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { normalizeStructuredWorkoutForPersistence } from './structured-workout-persistence'
import { resolveWorkoutTargeting } from '../../trigger/utils/workout-targeting'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot,
  validateStructuredWorkoutLimits,
  type ZoneProfileSnapshot
} from '../../shared/structured-workout-contract'
import { validateCanonicalSemantics } from '../../shared/workout-canonical-validation'
import { moveMessagesWithSteps } from './planned-workout-structure-sync'
import { nameStepsOutOfRange, unresolvedPaceMessage } from './step-issue-message'
import { normalizeWorkoutSport } from '../../shared/workout-support-matrix'
import { indoorPowerRanges, withIndoorFtp } from '../../shared/indoor-ftp'

/**
 * The thresholds and zones that the targets of a template refer to: those captured with the
 * template, else the athlete's settings for its sport.
 */
function mergeTemplateSettings(
  settings: any,
  workoutType: string,
  snapshot?: ZoneProfileSnapshot | null
) {
  const captured = <T>(ranges: T[] | undefined, live: unknown): any =>
    ranges?.length ? ranges : live || []
  return {
    ftp: Number(settings?.ftp || 0),
    lthr: Number(settings?.lthr || 0),
    maxHr: Number(settings?.maxHr || 0),
    thresholdPace: Number(snapshot?.pace?.thresholdMps || settings?.thresholdPace || 0),
    paceZones: captured(snapshot?.pace?.ranges, settings?.paceZones),
    powerZones: captured(
      indoorPowerRanges(snapshot?.power, workoutType, settings?.indoorFtp),
      settings?.powerZones
    ),
    hrZones: captured(snapshot?.heartRate?.ranges, settings?.hrZones)
  }
}

export async function resolveTemplateSportSettings(
  userId: string,
  workoutType: string,
  structure?: unknown
) {
  const settings = withIndoorFtp(
    await sportSettingsRepository.getForActivityType(userId, workoutType),
    workoutType
  )
  return mergeTemplateSettings(settings, workoutType, (structure as any)?.zoneProfileSnapshot)
}

function assertNoIssues(issues: Array<{ message: string }>) {
  if (issues.length) {
    throw createError({ statusCode: 400, message: issues[0]!.message, data: { issues } })
  }
}

/**
 * Checks the steps of a template the way the steps of a planned workout are checked when they are
 * saved by hand. With `normalize: false`, steps that are already canonical stay as they are.
 */
export async function prepareTemplateSteps(
  structure: any,
  options: {
    ownerUserId: string
    workoutType: string
    /** The stored structure that the steps replace. */
    previous?: unknown
    /** The structure whose captured thresholds apply. */
    capturedFrom?: unknown
    normalize?: boolean
  }
) {
  assertNoIssues(validateStructuredWorkoutLimits(structure))
  const { ownerUserId, workoutType, previous } = options
  const settings: any = withIndoorFtp(
    await sportSettingsRepository.getForActivityType(ownerUserId, workoutType),
    workoutType
  )
  const refs = mergeTemplateSettings(
    settings,
    workoutType,
    (options.capturedFrom as any)?.zoneProfileSnapshot
  )
  if (!refs.ftp) {
    const owner = await prisma.user.findUnique({
      where: { id: ownerUserId },
      select: { ftp: true }
    })
    refs.ftp = Number(owner?.ftp || 0)
  }

  const { targetPolicy, targetFormatPolicy } = resolveWorkoutTargeting(settings)
  const normalized =
    options.normalize === false
      ? structure
      : normalizeStructuredWorkoutForPersistence(structure, {
          refs,
          targetPolicy,
          targetFormatPolicy,
          workoutType,
          manualEdit: { previous }
        })
  const canonical = adaptStructuredWorkout(normalized, {
    source: 'TEMPLATE',
    forceReadapt: true,
    zoneProfileSnapshot: createZoneProfileSnapshot(refs)
  })
  // A copy of a saved workout is no edit: what is imperfect in it stays, marked as unresolved.
  const isEdit = options.normalize !== false
  if (!canonical || (isEdit && canonical.diagnostics?.length)) {
    const diagnostics = canonical?.diagnostics || []
    throw createError({
      statusCode: 422,
      message: unresolvedPaceMessage(canonical, diagnostics),
      data: { diagnostics }
    })
  }
  assertNoIssues([
    ...validateStructuredWorkoutLimits(canonical),
    ...(isEdit
      ? nameStepsOutOfRange(canonical, validateCanonicalSemantics(canonical, workoutType))
      : [])
  ])
  // The canonical fields replace their old values; the description and coach texts stay.
  const { diagnostics: _diagnostics, ...kept } = normalized
  return moveMessagesWithSteps(previous, { ...kept, ...canonical })
}

/** Whether two structures have the same steps, apart from the ids that the editor and charts add. */
export function hasSameSteps(first: any, second: any): boolean {
  const comparable = (structure: any) =>
    JSON.parse(
      JSON.stringify(structure?.steps ?? null, (key, value) => (key === 'uid' ? undefined : value))
    )
  return isDeepStrictEqual(comparable(first), comparable(second))
}

/** Where the type has intervals, its steps count, and exercises left from another sport do not. */
export function withoutLeftoverExercises(structure: any, type: string) {
  const sport = normalizeWorkoutSport(type)
  if (!['ride', 'run', 'swim'].includes(sport) || !structure?.steps?.length) return structure
  const { blocks: _blocks, exercises: _exercises, ...intervals } = structure
  return intervals
}

export function hasTemplateSteps(structure: any): boolean {
  return Boolean(
    structure?.steps?.length && !structure.blocks?.length && !structure.exercises?.length
  )
}
