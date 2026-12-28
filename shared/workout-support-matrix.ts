/**
 * Sport/target/destination acceptance matrix for canonical structured workouts.
 * Each cell documents whether a combination is supported end-to-end.
 */
import { adaptiveSport } from './adaptive-sports'
import { MULTISPORT } from './multisport'
import { isWholeSession, raceSports, sportFamily } from './sport-family'

export type SupportLevel = 'canonical' | 'converted' | 'display_only' | 'provider_raw' | 'rejected'

export type WorkoutSport = 'ride' | 'run' | 'swim' | 'strength' | 'other'
export type TargetKind = 'power' | 'heartRate' | 'pace' | 'cadence' | 'rpe' | 'freeform'
export type WorkoutDestination =
  'editor' | 'chart' | 'share' | 'intervals' | 'garmin' | 'rouvy' | 'zwo' | 'fit' | 'mrc' | 'erg'

type MatrixCell = Partial<Record<WorkoutDestination, SupportLevel>>

const RIDE_TARGETS: Record<TargetKind, MatrixCell> = {
  power: {
    editor: 'canonical',
    chart: 'canonical',
    share: 'canonical',
    intervals: 'canonical',
    garmin: 'canonical',
    rouvy: 'canonical',
    zwo: 'canonical',
    fit: 'canonical',
    mrc: 'canonical',
    erg: 'canonical'
  },
  heartRate: {
    editor: 'canonical',
    chart: 'canonical',
    share: 'canonical',
    intervals: 'canonical',
    garmin: 'converted',
    rouvy: 'display_only',
    zwo: 'converted',
    fit: 'converted',
    mrc: 'rejected',
    erg: 'rejected'
  },
  pace: {
    editor: 'display_only',
    chart: 'display_only',
    share: 'display_only',
    intervals: 'rejected',
    garmin: 'rejected',
    rouvy: 'rejected',
    zwo: 'rejected',
    fit: 'converted',
    mrc: 'rejected',
    erg: 'rejected'
  },
  cadence: {
    editor: 'canonical',
    chart: 'display_only',
    share: 'display_only',
    intervals: 'converted',
    garmin: 'converted',
    rouvy: 'display_only',
    zwo: 'display_only',
    fit: 'display_only',
    mrc: 'rejected',
    erg: 'rejected'
  },
  rpe: {
    editor: 'canonical',
    chart: 'display_only',
    share: 'display_only',
    intervals: 'converted',
    garmin: 'display_only',
    rouvy: 'display_only',
    zwo: 'display_only',
    fit: 'display_only',
    mrc: 'rejected',
    erg: 'rejected'
  },
  freeform: {
    editor: 'provider_raw',
    chart: 'display_only',
    share: 'display_only',
    intervals: 'converted',
    garmin: 'display_only',
    rouvy: 'display_only',
    zwo: 'display_only',
    fit: 'display_only',
    mrc: 'rejected',
    erg: 'rejected'
  }
}

const RUN_TARGETS: Record<TargetKind, MatrixCell> = {
  // In a run file Zwift reads Power as a share of the pace, so a power target cannot go there.
  power: {
    ...RIDE_TARGETS.power,
    rouvy: 'rejected',
    zwo: 'rejected',
    mrc: 'rejected',
    erg: 'rejected'
  },
  heartRate: {
    editor: 'canonical',
    chart: 'canonical',
    share: 'canonical',
    intervals: 'canonical',
    garmin: 'converted',
    rouvy: 'rejected',
    zwo: 'rejected',
    fit: 'converted',
    mrc: 'rejected',
    erg: 'rejected'
  },
  pace: {
    editor: 'canonical',
    chart: 'canonical',
    share: 'canonical',
    intervals: 'canonical',
    garmin: 'converted',
    rouvy: 'rejected',
    zwo: 'rejected',
    fit: 'converted',
    mrc: 'rejected',
    erg: 'rejected'
  },
  cadence: {
    editor: 'canonical',
    chart: 'display_only',
    share: 'display_only',
    intervals: 'converted',
    garmin: 'converted',
    rouvy: 'rejected',
    zwo: 'rejected',
    fit: 'display_only',
    mrc: 'rejected',
    erg: 'rejected'
  },
  rpe: RIDE_TARGETS.rpe,
  freeform: RIDE_TARGETS.freeform
}

// Garmin gets the targets of a swim as text in the step, see garmin-push.ts.
const SWIM_TARGETS: Record<TargetKind, MatrixCell> = {
  power: { editor: 'rejected', chart: 'rejected', share: 'rejected', intervals: 'rejected' },
  heartRate: {
    editor: 'canonical',
    chart: 'canonical',
    share: 'canonical',
    intervals: 'converted',
    garmin: 'converted',
    rouvy: 'rejected',
    zwo: 'rejected',
    fit: 'converted',
    mrc: 'rejected',
    erg: 'rejected'
  },
  pace: {
    editor: 'canonical',
    chart: 'canonical',
    share: 'canonical',
    intervals: 'converted',
    garmin: 'converted',
    rouvy: 'rejected',
    zwo: 'rejected',
    fit: 'converted',
    mrc: 'rejected',
    erg: 'rejected'
  },
  cadence: { editor: 'display_only', chart: 'display_only', share: 'display_only' },
  rpe: {
    editor: 'canonical',
    chart: 'display_only',
    share: 'display_only',
    intervals: 'converted',
    garmin: 'converted',
    rouvy: 'rejected',
    zwo: 'rejected',
    fit: 'display_only',
    mrc: 'rejected',
    erg: 'rejected'
  },
  freeform: {
    editor: 'provider_raw',
    chart: 'display_only',
    share: 'display_only',
    intervals: 'converted',
    garmin: 'display_only',
    rouvy: 'rejected',
    zwo: 'rejected',
    fit: 'display_only',
    mrc: 'rejected',
    erg: 'rejected'
  }
}

const STRENGTH_TARGETS: Record<TargetKind, MatrixCell> = {
  power: { editor: 'rejected', chart: 'rejected', share: 'rejected', intervals: 'rejected' },
  heartRate: { editor: 'display_only', chart: 'display_only', share: 'display_only' },
  pace: { editor: 'rejected', chart: 'rejected', share: 'rejected', intervals: 'rejected' },
  cadence: { editor: 'rejected', chart: 'rejected', share: 'rejected', intervals: 'rejected' },
  rpe: {
    editor: 'canonical',
    chart: 'display_only',
    share: 'display_only',
    intervals: 'converted',
    garmin: 'rejected',
    rouvy: 'rejected',
    zwo: 'rejected',
    fit: 'rejected',
    mrc: 'rejected',
    erg: 'rejected'
  },
  freeform: {
    editor: 'provider_raw',
    chart: 'display_only',
    share: 'display_only',
    intervals: 'converted',
    garmin: 'rejected',
    rouvy: 'rejected',
    zwo: 'rejected',
    fit: 'rejected',
    mrc: 'rejected',
    erg: 'rejected'
  }
}

export const WORKOUT_SUPPORT_MATRIX: Record<WorkoutSport, Record<TargetKind, MatrixCell>> = {
  ride: RIDE_TARGETS,
  run: RUN_TARGETS,
  swim: SWIM_TARGETS,
  strength: STRENGTH_TARGETS,
  // A type that names no sport may well be a ride.
  other: { ...RUN_TARGETS, power: RIDE_TARGETS.power }
}

export function normalizeWorkoutSport(type?: string | null): WorkoutSport {
  const normalized = String(type || '').toLowerCase()
  // Motorcycling and horseback riding are no cycling.
  if (/motor|horse/.test(normalized) || adaptiveSport(normalized) || isWholeSession(normalized))
    return 'other'
  if (/ride|riding|bike|biking|cycl|\bmtb\b|\bspin/.test(normalized)) return 'ride'
  if (/run|walk|\bhik|\bjog|treadmill/.test(normalized)) return 'run'
  if (normalized.includes('swim')) return 'swim'
  if (/gym|weight|strength|resistance/.test(normalized)) return 'strength'
  return 'other'
}

/** The sport of a template by its type, as the library names it. */
export function sportOfType(type?: string | null): string {
  const sports: Record<string, string> = {
    ride: 'Cycling',
    run: 'Running',
    swim: 'Swimming',
    strength: 'Strength'
  }
  return sports[normalizeWorkoutSport(type)] ?? 'Other'
}

export const isHike = (type?: string | null) => /\bhik/i.test(String(type || ''))

/** Sports without a place of their own in the matrix, by the words that name them. */
const OTHER_SPORTS =
  /row|snowboard|ski(?!ll)|skat|kayak|canoe|paddl|surf|sail|yoga|pilates|elliptical|stair|climb|boulder|crossfit|hyrox|hiit|box|martial|golf|tennis|squash|badminton|soccer|football|basketball|baseball|volleyball/

/**
 * The sport that a type names in free text, or null when it names none, as "Active Recovery" or
 * an empty type.
 */
export function namedWorkoutSport(type?: string | null): string | null {
  const sport = normalizeWorkoutSport(type)
  // A hike has the targets of a run, but the steps of a run do not fit it.
  if (sport === 'run' && isHike(type)) return 'hike'
  if (sport !== 'other') return sport
  if (isWholeSession(type)) return 'multisport'
  const adaptive = adaptiveSport(type)
  if (adaptive) return adaptive
  return OTHER_SPORTS.exec(String(type || '').toLowerCase())?.[0] ?? null
}

/**
 * Whether a new type makes the planned distance and intensity those of another sport. A type that
 * named no sport, such as a plain "Workout", only gets one.
 */
export function isMovedToOtherSport(from?: string | null, to?: string | null): boolean {
  const sport = namedWorkoutSport(from)
  if (!sport) return false
  if (sport !== namedWorkoutSport(to)) return true
  return sport === 'run' && (sportFamily(from) === 'Walk') !== (sportFamily(to) === 'Walk')
}

export function getSupportLevel(
  sport: WorkoutSport,
  target: TargetKind,
  destination: WorkoutDestination
): SupportLevel {
  return WORKOUT_SUPPORT_MATRIX[sport]?.[target]?.[destination] || 'rejected'
}

export function destinationAllowsExport(level: SupportLevel): boolean {
  return level === 'canonical' || level === 'converted'
}

export function detectStepTargetKinds(step: any): TargetKind[] {
  const kinds: TargetKind[] = []
  if (step?.power) kinds.push('power')
  if (step?.heartRate || step?.hr) kinds.push('heartRate')
  if (step?.pace) kinds.push('pace')
  if (step?.cadence) kinds.push('cadence')
  if (step?.rpe) kinds.push('rpe')
  if (!kinds.length && (step?.text || step?.note || step?.description)) kinds.push('freeform')
  return kinds.length ? kinds : ['freeform']
}

export type DestinationValidationIssue = {
  path: string
  target: TargetKind
  level: SupportLevel
  message: string
  /** A refusal that the export explains in its own words. */
  reason?: 'ride_only' | 'garmin_strength' | 'open_step' | 'heart_rate_step'
  stepName?: string
}

/** Formats that hold bike workouts only. */
const RIDE_ONLY_DESTINATIONS = new Set<WorkoutDestination>(['zwo', 'rouvy', 'mrc', 'erg'])

/** Whole sessions with a ride in them use cycling FTP for their power targets and load. */
export function usesGeneralFtp(type?: string | null): boolean {
  const sport = namedWorkoutSport(type)
  if (sport === 'multisport') return raceSports(type)?.includes('Ride') ?? true
  return sport === null || sport === 'ride'
}

/** Whether ZWO, ROUVY, MRC and ERG can be offered for a workout of this type. */
export function isRideOnlyExportType(type?: string | null): boolean {
  if (MULTISPORT.test(type || '')) return false
  const sport = namedWorkoutSport(type)
  return sport === null || sport === 'ride'
}

/**
 * Whether the FTP stored with a workout is one of its sport. Intervals.icu sends that one; on
 * other workouts that aren't rides it is the cycling FTP that an earlier calculation used.
 */
export function hasFtpOfItsSport(workout: { type?: string | null; source?: string | null }) {
  return usesGeneralFtp(workout.type) || workout.source === 'intervals'
}

const hasStepLength = (step: any) =>
  [step?.durationSec, step?.durationSeconds, step?.duration, step?.distance].some(
    (value) => Number(value) > 0
  )

/** ROUVY takes a ZWO file. */
const ZWO_FILE_DESTINATIONS = new Set<WorkoutDestination>(['zwo', 'rouvy'])

const hasTargetAmount = (target: any) =>
  [target?.value, target?.range?.start, target?.range?.end].some((value) => Number(value) > 0)

/** Formats that need a power for every step. */
const POWER_ONLY_DESTINATIONS = new Set<WorkoutDestination>(['mrc', 'erg'])

const INTERVAL_FILE_FORMATS = new Set<WorkoutDestination>(['zwo', 'fit', 'mrc', 'erg'])

/** Cues that go along with a target. A format that cannot hold one leaves it out. */
const SECONDARY_CUES = new Set<TargetKind>(['cadence', 'rpe'])

/** Formats with a step that has no target, which is what a step with cadence alone becomes. */
const OPEN_STEP_DESTINATIONS = new Set<WorkoutDestination>(['zwo', 'fit', 'rouvy'])

/** Validates whether canonical steps can be exported to a destination. */
export function validateCanonicalForDestination(
  structure: { steps?: any[]; exercises?: any[]; blocks?: any[] },
  sportType: string | null | undefined,
  destination: WorkoutDestination
): DestinationValidationIssue[] {
  const sport = normalizeWorkoutSport(sportType)
  const issues: DestinationValidationIssue[] = []

  // The download formats hold intervals only, so a list of exercises would come out empty.
  const hasExercises = Boolean(structure.exercises?.length || structure.blocks?.length)
  if (
    hasExercises &&
    INTERVAL_FILE_FORMATS.has(destination) &&
    (sport === 'strength' || !structure.steps?.length)
  ) {
    return [
      {
        path: structure.exercises?.length ? 'exercises' : 'blocks',
        target: 'freeform',
        level: 'rejected',
        message: 'This workout is a list of exercises, which this file format cannot express.'
      }
    ]
  }

  if (RIDE_ONLY_DESTINATIONS.has(destination) && !isRideOnlyExportType(sportType)) {
    return [
      {
        path: 'type',
        target: 'freeform',
        level: 'rejected',
        reason: 'ride_only',
        message: `${destination} takes rides only`
      }
    ]
  }

  // Garmin gets steps only, and the fields of its strength steps are not publicly documented.
  if (
    hasExercises &&
    destination === 'garmin' &&
    (sport === 'strength' || !structure.steps?.length)
  ) {
    return [
      {
        path: structure.exercises?.length ? 'exercises' : 'blocks',
        target: 'freeform',
        level: 'rejected',
        reason: 'garmin_strength',
        message: 'Strength exercises cannot be sent to Garmin'
      }
    ]
  }

  // Strength exports are driven by native strength structures (`blocks` / `exercises`), not
  // interval-style `steps`. When blocks/exercises exist, step-level target validation can
  // falsely block exports (e.g. leftover steps from legacy normalization).
  if (sport === 'strength' && hasExercises) {
    return []
  }

  const visit = (steps: any[] | undefined, path: string) => {
    if (!Array.isArray(steps)) return
    for (let index = 0; index < steps.length; index++) {
      const step = steps[index]
      const stepPath = `${path}[${index}]`
      if (Array.isArray(step?.steps) && step.steps.length > 0) {
        visit(step.steps, `${stepPath}.steps`)
        continue
      }
      const targets = detectStepTargetKinds(step)
      // A step with a length and no target is an open step.
      if (targets.length === 1 && targets[0] === 'freeform' && hasStepLength(step)) {
        if (POWER_ONLY_DESTINATIONS.has(destination)) {
          issues.push({
            path: stepPath,
            target: 'freeform',
            level: 'rejected',
            reason: 'open_step',
            stepName: step.name || step.type || String(index + 1),
            message: `An open step cannot be exported to ${destination}`
          })
        }
        continue
      }
      // ZWO holds no heart rate, so such a step would be ridden without any target.
      if (
        ZWO_FILE_DESTINATIONS.has(destination) &&
        sport === 'ride' &&
        targets.includes('heartRate') &&
        !targets.includes('power') &&
        hasTargetAmount(step.heartRate || step.hr)
      ) {
        issues.push({
          path: stepPath,
          target: 'heartRate',
          level: 'rejected',
          reason: 'heart_rate_step',
          stepName: step.name || step.type || String(index + 1),
          message: `A heart rate step cannot be exported to ${destination}`
        })
        continue
      }
      const hasSupportedTarget = targets.some((target) =>
        destinationAllowsExport(getSupportLevel(sport, target, destination))
      )
      for (const target of targets) {
        const level = getSupportLevel(sport, target, destination)
        if (hasSupportedTarget && SECONDARY_CUES.has(target)) continue
        if (
          // The effort of a swim is read from its name and text, on a watch too.
          (target === 'cadence' || (target === 'rpe' && sport === 'swim')) &&
          targets.length === 1 &&
          level === 'display_only' &&
          OPEN_STEP_DESTINATIONS.has(destination)
        ) {
          continue
        }
        if (!destinationAllowsExport(level)) {
          issues.push({
            path: stepPath,
            target,
            level,
            stepName: step.name || step.type || String(index + 1),
            message: `${target} targets are ${level} for ${sport} exports to ${destination}`
          })
        }
      }
    }
  }

  visit(structure.steps, 'steps')

  return issues
}

/**
 * Whether the power zones of a profile say something about a workout: those of cycling don't fit a
 * run, which gets the general profile when the athlete has none for running.
 */
export function hasPowerZonesOfItsSport(
  type: string | null | undefined,
  profile: { isDefault?: boolean; types?: string[]; powerZones?: unknown } | null | undefined
): boolean {
  if (usesGeneralFtp(type)) return true
  return hasOwnFtp(profile) && Array.isArray(profile?.powerZones) && profile.powerZones.length > 0
}

/** Whether the FTP of a profile is one of another sport: not the general one, nor shared with rides. */
export function hasOwnFtp(
  profile: { isDefault?: boolean; types?: string[] } | null | undefined
): boolean {
  return Boolean(
    profile &&
    !profile.isDefault &&
    !profile.types?.some((type) => namedWorkoutSport(type) === 'ride')
  )
}
