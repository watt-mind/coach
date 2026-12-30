import { Prisma } from '@prisma/client'
import { adaptStructuredWorkout } from '../../../shared/structured-workout-contract'
import { withIndoorFtp } from '../../../shared/indoor-ftp'
import {
  buildTemplateStructureWriteData,
  scheduledStructure
} from '../canonical-planned-workout-write'
import { scheduledDurationSec } from '../scheduled-duration'
import { hasNoDuration } from '../planned-workout-kind'
import { isIntervalsEventId } from '../intervals'
import { plannedStepsHash } from '../outdated-adherence'
import {
  copiedEnteredLoad,
  enteredLoadMark,
  enteredLoadOf,
  hasHandSetMark,
  markHandSetLoad
} from '../template-load'
import { getStructuredWorkoutStepDurationSec } from '../../../shared/planned-step-scaling'
import { isStrengthRoutine, strengthSessionTss } from '../../../shared/strength-load'
import { isMovedToOtherSport } from '../../../shared/workout-support-matrix'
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

const isSameText = (a: unknown, b: unknown) => String(a ?? '').trim() === String(b ?? '').trim()

/** The editor shows and sends `Workout` for a session without a type or category. */
const isSameChoice = (a: unknown, b: unknown) => (a || 'Workout') === (b || 'Workout')

/** A load of zero is a choice; a session without a load counts with an estimate. */
const isSameLoad = (a: unknown, b: unknown) => (a ?? null) === (b ?? null)

const hasSameSteps = (stored: unknown, sent: unknown) =>
  Boolean(stored) &&
  plannedStepsHash(adaptStructuredWorkout(stored, { source: 'TEMPLATE' })) ===
    plannedStepsHash(sent)

/** Whether the editor changed the load along with the duration, which it does within rounding. */
const isScaledLoad = (stored: any, { tss, durationSec, structuredWorkout }: ArchitectWorkout) => {
  if (!stored.tss || !tss || !durationSec || durationSec === stored.durationSec) return false
  const fromSec =
    stored.durationSec || getStructuredWorkoutStepDurationSec(stored.structuredWorkout)
  if (fromSec && Math.abs((stored.tss * durationSec) / fromSec - tss) <= 1) return true
  return (
    isStrengthRoutine(structuredWorkout) &&
    stored.tss === strengthSessionTss(stored.durationSec) &&
    tss === strengthSessionTss(durationSec)
  )
}

/**
 * A library session added to an active plan, with the athlete's paces. A duration that came from the
 * paces at the time it was saved is calculated again, as when it is scheduled.
 */
export function athletesLibrarySession<W extends ArchitectWorkout>(sent: W, profiles: any[]): W {
  if (!sent.structuredWorkout) return sent
  const sportSettings = withIndoorFtp(
    sportSettingsRepository.forActivityType(profiles, sent.type || ''),
    sent.type
  )
  const scheduled = scheduledStructure(sent.structuredWorkout, sportSettings)
  return {
    ...sent,
    structuredWorkout: scheduled,
    durationSec:
      scheduledDurationSec({
        saved: sent.structuredWorkout,
        scheduled,
        durationSec: sent.durationSec,
        sportSettings,
        workoutType: sent.type
      }) ?? null
  }
}

/**
 * What a save of the plan editor writes to a workout, new or `stored`. The editor sends every
 * workout, so steps that are as stored stay untouched: a new revision would cancel their pending
 * update for Intervals.icu. `sendsNullLoads` says that the editor sends null for a session without a
 * load, so that its 0 is an entered one.
 */
export function architectWorkoutWrite(
  sent: ArchitectWorkout,
  stored: any,
  profiles: any[],
  sendsNullLoads = false
): {
  fields: Omit<ArchitectWorkout, 'structuredWorkout'> & Record<string, any>
  structureChanged: boolean
} {
  const { title, description, type, durationSec, tss, category, structuredWorkout } = sent
  const fields: ArchitectWorkout & { rawJson?: Record<string, unknown> } = {
    title,
    description,
    type,
    durationSec,
    tss,
    category
  }

  if (!structuredWorkout) {
    // An explicit null clears the saved prescription; an omitted structure keeps it
    const clears = structuredWorkout === null && Boolean(stored?.structuredWorkout)
    const changesLoad = stored && !isSameLoad(stored.tss, tss)
    const keepsEntered = clears && hasHandSetMark(stored.structuredWorkout)
    if (clears || (changesLoad && !stored.structuredWorkout)) {
      const { coachWattsEnteredLoad: _old, ...raw } = stored.rawJson ?? {}
      if (
        tss !== null &&
        (tss > 0 || sendsNullLoads) &&
        (changesLoad || keepsEntered) &&
        !hasNoDuration(sent)
      ) {
        fields.rawJson = { ...raw, ...enteredLoadMark(tss) }
      } else if (enteredLoadOf(stored.rawJson) !== undefined) {
        fields.rawJson = raw
      }
    }
    if (!clears) {
      const isOtherSport =
        stored && !stored.structuredWorkout && isMovedToOtherSport(stored.type, type)
      return {
        fields: isOtherSport ? { ...fields, distanceMeters: null, workIntensity: null } : fields,
        structureChanged: false
      }
    }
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
  // A TSS the coach entered stands over the structure's estimate. Pages opened before a release send
  // 0 for a library session that has none, also when they repeat the save that calculated one. A
  // stored 0 stays.
  const keepsZero = sendsNullLoads || (stored?.tss === 0 && stored.structuredWorkout)
  const isEntered = (tss ?? 0) > 0 || (tss === 0 && keepsZero)
  // A new session can only bring the mark of the one it was copied from.
  const marksLoad =
    (tss ?? 0) > 0 &&
    (stored
      ? !isSameLoad(tss, stored.tss) &&
        !isScaledLoad(stored, sent) &&
        ![data.tss, structuredWorkout.loadRating?.tss].includes(tss)
      : hasHandSetMark(structuredWorkout))
  if (isEntered) data.tss = tss
  // Later recalculations keep an entered load by this mark, and an emptied load loses it.
  const marksZero = sendsNullLoads && tss === 0 && stored?.tss !== 0
  const unmarks = sendsNullLoads && tss === null && stored?.structuredWorkout?.isLoadHandSet
  const isHandSet = marksZero || marksLoad ? true : unmarks ? false : null

  if (hasSameSteps(stored?.structuredWorkout, structuredWorkout)) {
    const isSameSession =
      isSameChoice(stored.type, type) && isSameValue(stored.durationSec, durationSec)
    // A save of something else leaves a session without a load as it is.
    const staysWithoutLoad = isSameSession && tss === null && stored.tss == null
    const loadRating = data.structuredWorkout?.loadRating
    // A newly calculated load comes with its rating.
    const structure =
      !isEntered && !staysWithoutLoad && loadRating && !isSameLoad(data.tss, stored.tss)
        ? { ...stored.structuredWorkout, loadRating }
        : stored.structuredWorkout
    return {
      fields: {
        ...fields,
        ...((isHandSet !== null || structure !== stored.structuredWorkout) && {
          structuredWorkout: isHandSet === null ? structure : markHandSetLoad(structure, isHandSet)
        }),
        tss: staysWithoutLoad ? null : data.tss,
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
  // A template is local; a session on Intervals.icu stays connected to its event.
  if (stored?.syncStatus === 'PENDING' || isIntervalsEventId(stored?.externalId)) {
    delete data.syncStatus
    delete data.syncError
  }
  // New steps keep the mark of an entered load.
  const keepsMark =
    isEntered &&
    (hasHandSetMark(stored?.structuredWorkout) ||
      (stored && !stored.structuredWorkout && copiedEnteredLoad(stored) === tss))
  if (isHandSet !== null || keepsMark) {
    data.structuredWorkout = markHandSetLoad(data.structuredWorkout, isHandSet ?? true)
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

const COMPARISONS: Record<string, (a: unknown, b: unknown) => boolean> = {
  title: isSameText,
  description: isSameText,
  type: isSameChoice,
  category: isSameChoice,
  tss: isSameLoad
}

/** The part of these fields that differs from the stored workout, steps included. */
export function changedSessionFields(stored: any, fields: Record<string, any>) {
  const changed: Record<string, any> = {}
  for (const key of COMPARED_FIELDS) {
    const isSame = COMPARISONS[key] ?? isSameValue
    if (fields[key] !== undefined && !isSame(fields[key], stored[key])) {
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

const PUBLISHED_FIELDS = ['title', 'description', 'type', 'durationSec', 'tss', 'structuredWorkout']

/** Whether Intervals.icu has an event of the workout that these changes make outdated. */
export function changesPublishedEvent(stored: any, changed: Record<string, any>) {
  return isIntervalsEventId(stored.externalId) && PUBLISHED_FIELDS.some((key) => key in changed)
}
