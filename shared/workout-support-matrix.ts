/**
 * Sport/target/destination acceptance matrix for canonical structured workouts.
 * Each cell documents whether a combination is supported end-to-end.
 */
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
  power: RIDE_TARGETS.power,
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

const SWIM_TARGETS: Record<TargetKind, MatrixCell> = {
  power: { editor: 'rejected', chart: 'rejected', share: 'rejected', intervals: 'rejected' },
  heartRate: {
    editor: 'canonical',
    chart: 'canonical',
    share: 'canonical',
    intervals: 'converted',
    garmin: 'display_only',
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
    garmin: 'display_only',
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
    garmin: 'display_only',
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
  other: RUN_TARGETS
}

export function normalizeWorkoutSport(type?: string | null): WorkoutSport {
  const normalized = String(type || '').toLowerCase()
  if (/ride|riding|bike|biking|cycl|\bmtb\b|\bspin/.test(normalized)) return 'ride'
  if (/run|walk|\bjog|treadmill/.test(normalized)) return 'run'
  if (normalized.includes('swim')) return 'swim'
  if (/gym|weight|strength|resistance/.test(normalized)) return 'strength'
  return 'other'
}

/** Sports without a place of their own in the matrix, by the words that name them. */
const OTHER_SPORTS =
  /hik|row|snowboard|ski(?!ll)|skat|kayak|canoe|paddl|surf|sail|yoga|pilates|elliptical|stair|climb|boulder|crossfit|hyrox|hiit|box|martial|golf|tennis|squash|badminton|soccer|football|basketball|baseball|volleyball/

/**
 * The sport that a type names in free text, or null when it names none, as "Active Recovery" or
 * an empty type.
 */
export function namedWorkoutSport(type?: string | null): string | null {
  const sport = normalizeWorkoutSport(type)
  if (sport !== 'other') return sport
  return OTHER_SPORTS.exec(String(type || '').toLowerCase())?.[0] ?? null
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
}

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
      const hasSupportedTarget = targets.some((target) =>
        destinationAllowsExport(getSupportLevel(sport, target, destination))
      )
      for (const target of targets) {
        const level = getSupportLevel(sport, target, destination)
        if (hasSupportedTarget && SECONDARY_CUES.has(target)) continue
        if (
          target === 'cadence' &&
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
            message: `${target} targets are ${level} for ${sport} exports to ${destination}`
          })
        }
      }
    }
  }

  visit(structure.steps, 'steps')

  return issues
}
