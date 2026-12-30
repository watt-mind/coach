import { createError } from 'h3'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot,
  type CanonicalStructuredWorkout,
  type StructureSource,
  type ZoneProfileSnapshot
} from '../../shared/structured-workout-contract'
import {
  normalizeWorkoutSport,
  validateCanonicalForDestination,
  type DestinationValidationIssue,
  type WorkoutDestination
} from '../../shared/workout-support-matrix'
import {
  cssPaceTarget,
  isIntervalsImport,
  splitPaceTarget
} from '../../shared/planned-step-distance'
import { readPlannedSteps } from '../../shared/planned-step-reading'
import { expandWallRests } from '../../shared/planned-wall-rests'
import { swimStepCues } from '../../shared/swim-step-cues'
import { listExecutablePlannedSteps } from '../../shared/planned-step-traversal'
import { WorkoutConverter } from './workout-converter'
import { namesRest } from './workout-parser'
import { buildGarminTrainingPayload, type GarminTargetThresholds } from './garmin-push'
import { formatStrengthWorkoutText } from './strength-exercise-library'
import {
  resolveWorkoutExportContext,
  type PlannedWorkoutExportSource
} from './workout-export-settings'

type ConverterWorkout = Parameters<typeof WorkoutConverter.toZWO>[0]

export type WorkoutExportDestination =
  'intervals' | 'garmin' | 'rouvy' | 'zwo' | 'fit' | 'mrc' | 'erg'

const DOWNLOAD_DESTINATIONS = new Set<WorkoutExportDestination>(['zwo', 'fit', 'mrc', 'erg'])

function mapExportDestination(destination: WorkoutExportDestination): WorkoutDestination {
  if (destination === 'rouvy') return 'rouvy'
  if (destination === 'garmin') return 'garmin'
  if (DOWNLOAD_DESTINATIONS.has(destination)) return destination
  return 'intervals'
}

/** Whether the text of our editor can hold the send-off: "on 2:00" at the end of the line. */
const isWritableSendoff = (step: any) =>
  Math.round(Number(step.sendoffSeconds)) < 6000 && !namesRest(String(step.name || ''))

type SwimContext = { thresholdPace?: number; exactTargets?: boolean }

function converterStep(step: any, swim: SwimContext | null): any {
  if (!step || typeof step !== 'object') return step
  const result: any = { ...step }
  const writtenPace = swim && (splitPaceTarget(step) || cssPaceTarget(step, swim.thresholdPace))
  const pace = writtenPace || result.pace
  // No format has a field for them. Our own editor would save them into the name.
  const cues = swim && !swim.exactTargets ? swimStepCues(step, step.name) : ''
  if (cues) result.name = [step.name, cues].filter(Boolean).join(', ')
  if (pace?.unresolved) delete result.pace
  else if (pace?.metric === 'pace' && pace?.rangeMps) {
    result.pace = {
      range: { start: pace.rangeMps.min, end: pace.rangeMps.max },
      units: 'm/s',
      kind: pace.kind,
      ramp: pace.ramp
    }
  }
  if (Array.isArray(result.steps)) {
    result.steps = result.steps.map((child: any) => converterStep(child, swim))
  }
  return result
}

function hasUnresolvedTargetOnly(steps: any[] | undefined): boolean {
  return (steps || []).some((step) =>
    step?.steps?.length
      ? hasUnresolvedTargetOnly(step.steps)
      : Boolean(step?.pace?.unresolved) &&
        !splitPaceTarget(step) &&
        !step.power &&
        !step.heartRate &&
        !step.rpe
  )
}

export function canonicalizeForProvider(
  structure: unknown,
  options: { source?: StructureSource; zoneProfileSnapshot?: ZoneProfileSnapshot } = {}
): CanonicalStructuredWorkout {
  const canonical = adaptStructuredWorkout(structure, options)
  if (!canonical) throw createError({ statusCode: 400, message: 'Invalid structured workout' })
  // Stored steps can hold an unresolved pace without diagnostics, which a provider would fill in.
  if ((canonical.diagnostics || []).length > 0 || hasUnresolvedTargetOnly(canonical.steps)) {
    throw createError({
      statusCode: 422,
      message: 'Workout has unresolved targets and cannot be exported.',
      data: { diagnostics: canonical.diagnostics }
    })
  }
  return canonical
}

function refusalMessage(issue: DestinationValidationIssue): string {
  if (issue.reason === 'ride_only') {
    return 'ROUVY, ZWO, MRC and ERG take rides only. Use FIT or Intervals.icu for this workout.'
  }
  if (issue.reason === 'garmin_strength') {
    return 'Strength workouts cannot be sent to Garmin yet. Publish to Intervals.icu instead.'
  }
  if (issue.reason === 'open_step') {
    return `The step "${issue.stepName}" has no power target, which MRC and ERG files cannot express. Use FIT or ZWO instead.`
  }
  if (issue.reason === 'heart_rate_step') {
    return `The step "${issue.stepName}" has a heart rate target and no power target, which ZWO files cannot express. Use FIT instead.`
  }
  if (issue.stepName) {
    return `The step "${issue.stepName}" has a target that this sport or format does not support. Choose another kind of target, or none.`
  }
  return issue.message
}

function noStepsError() {
  return createError({
    statusCode: 422,
    message: 'This workout has no steps, so there is nothing to export.'
  })
}

export type CanonicalExportOptions = {
  destination: WorkoutExportDestination
  title: string
  description: string
  type?: string | null
  /** @deprecated Prefer `workout` so export uses frozen generation snapshots. */
  ftp?: number | null
  structure: unknown
  zoneProfileSnapshot?: ZoneProfileSnapshot
  durationSec?: number | null
  distanceMeters?: number | null
  /** Planned workout id — used as Garmin workoutSourceId when destination is garmin. */
  sourceId?: string | null
  workout?: PlannedWorkoutExportSource | null
  liveSportSettings?: any | null
  liveUserFtp?: number | null
  /** The text is for our own editor, not for Intervals.icu. */
  exactTargets?: boolean
}

function buildConverterWorkout(
  canonical: CanonicalStructuredWorkout,
  options: Omit<CanonicalExportOptions, 'destination'>,
  exportContext: ReturnType<typeof resolveWorkoutExportContext>
): ConverterWorkout {
  const type = options.type || options.workout?.type || undefined
  const thresholdPace =
    Number(
      exportContext.sportSettings?.thresholdPace ||
        options.liveSportSettings?.thresholdPace ||
        canonical.zoneProfileSnapshot.pace?.thresholdMps
    ) || undefined
  const swim =
    normalizeWorkoutSport(type) === 'swim'
      ? { thresholdPace, exactTargets: options.exactTargets }
      : null
  return {
    title: options.title,
    description: options.description,
    type,
    ftp: exportContext.ftp ?? undefined,
    thresholdPace,
    steps: canonical.steps.map((step) => converterStep(step, swim)),
    exercises: canonical.exercises,
    messages: canonical.messages,
    sportSettings: exportContext.sportSettings as ConverterWorkout['sportSettings'],
    generationSettingsSnapshot:
      exportContext.generationSettingsSnapshot as ConverterWorkout['generationSettingsSnapshot']
  }
}

/** The workout in canonical units, its steps as every reader takes them, and the settings of its export. */
function canonicalizeForExport(
  options: Omit<CanonicalExportOptions, 'destination'>,
  device = false
) {
  const exportContext = resolveWorkoutExportContext({
    type: options.type,
    workout: options.workout,
    liveSportSettings: options.liveSportSettings,
    liveUserFtp: options.liveUserFtp,
    explicitFtp: options.ftp
  })
  const live = createZoneProfileSnapshot({
    ...options.liveSportSettings,
    thresholdPace:
      exportContext.sportSettings?.thresholdPace || options.liveSportSettings?.thresholdPace
  })
  const snapshot = options.zoneProfileSnapshot
  // A watch can guide a timed step without an alert. File exports still require every target.
  const stored = device
    ? adaptStructuredWorkout(options.structure, {
        zoneProfileSnapshot: {
          ...live,
          ...snapshot,
          pace: {
            unit: 'm/s',
            ...live.pace,
            ...snapshot?.pace,
            ranges: (snapshot?.pace?.ranges?.length ? snapshot : live).pace?.ranges ?? []
          }
        }
      })
    : canonicalizeForProvider(options.structure, { zoneProfileSnapshot: snapshot })
  if (!stored) throw noStepsError()
  const canonical = {
    ...stored,
    // Read first: the time of a swim, and so its rest, can follow from the target of its set.
    steps: expandWallRests(
      readPlannedSteps(stored.steps, { isImport: isIntervalsImport(options.structure) }),
      {
        thresholdPace:
          Number(
            exportContext.sportSettings?.thresholdPace ||
              options.liveSportSettings?.thresholdPace ||
              stored.zoneProfileSnapshot.pace?.thresholdMps
          ) || undefined,
        ...(options.exactTargets &&
          normalizeWorkoutSport(options.type) === 'swim' && { keepsSendoff: isWritableSendoff })
      }
    )
  }
  return { canonical, exportContext }
}

/** The workout for a converter, with the thresholds and zones that its targets refer to. */
function prepareExport(
  { canonical, exportContext }: ReturnType<typeof canonicalizeForExport>,
  options: Omit<CanonicalExportOptions, 'destination'>
) {
  const generationSettingsSnapshot =
    exportContext.generationSettingsSnapshot ||
    ({
      thresholds: {
        ftp: exportContext.ftp,
        lthr: exportContext.sportSettings?.lthr ?? null,
        thresholdPace:
          exportContext.sportSettings?.thresholdPace ??
          canonical.zoneProfileSnapshot.pace?.thresholdMps ??
          null
      },
      zones: {
        pace: canonical.zoneProfileSnapshot.pace?.ranges || [],
        heartRate: canonical.zoneProfileSnapshot.heartRate?.ranges || [],
        power: canonical.zoneProfileSnapshot.power?.ranges || []
      },
      targetPolicy: exportContext.sportSettings?.targetPolicy ?? null,
      loadPreference: exportContext.sportSettings?.loadPreference ?? null
    } as Record<string, unknown>)
  const workout = buildConverterWorkout(canonical, options, {
    ...exportContext,
    generationSettingsSnapshot
  })
  const thresholds: GarminTargetThresholds = {
    ftp: exportContext.ftp ?? undefined,
    lthr: Number(exportContext.sportSettings?.lthr) || undefined,
    maxHr: Number(exportContext.sportSettings?.maxHr) || undefined,
    hrZones:
      (generationSettingsSnapshot as any)?.zones?.heartRate?.length > 0
        ? (generationSettingsSnapshot as any).zones.heartRate
        : exportContext.sportSettings?.hrZones || undefined,
    powerZones:
      (generationSettingsSnapshot as any)?.zones?.power?.length > 0
        ? (generationSettingsSnapshot as any).zones.power
        : exportContext.sportSettings?.powerZones || undefined,
    paceZones:
      (generationSettingsSnapshot as any)?.zones?.pace?.length > 0
        ? (generationSettingsSnapshot as any).zones.pace
        : exportContext.sportSettings?.paceZones || undefined
  }

  return { workout, thresholds }
}

/** Steps with the thresholds and zones that turn their targets into watts, bpm and m/s. */
export function resolveStepsForDevice(options: Omit<CanonicalExportOptions, 'destination'>) {
  const { workout, thresholds } = prepareExport(canonicalizeForExport(options, true), options)
  return { steps: (workout.steps || []) as any[], thresholds }
}

/** Single export adapter for Intervals, Garmin, Rouvy, and device download formats. */
export function serializeCanonicalForProvider(
  options: CanonicalExportOptions
): string | Uint8Array | Record<string, unknown> {
  const prepared = canonicalizeForExport(options)
  const { canonical } = prepared

  const destinationIssues = validateCanonicalForDestination(
    canonical,
    options.type,
    mapExportDestination(options.destination)
  )
  if (destinationIssues.length > 0) {
    throw createError({
      statusCode: 422,
      message: refusalMessage(destinationIssues[0]!),
      data: { issues: destinationIssues }
    })
  }

  // Intervals.icu gets a list of exercises as text. Everything else is made of steps.
  const isStrength = normalizeWorkoutSport(options.type) === 'strength'
  const exerciseText =
    options.destination === 'intervals' &&
    (canonical.exercises?.length ||
      (canonical.blocks?.length && (!isStrength || !canonical.steps.length)))
      ? formatStrengthWorkoutText(canonical)
      : null
  if (exerciseText === '') throw noStepsError()
  // Next to the steps of another sport, the exercises are words that must not read as steps.
  const hasBoth =
    Boolean(exerciseText) && !isStrength && listExecutablePlannedSteps(canonical.steps).length > 0
  if (exerciseText === null && !listExecutablePlannedSteps(canonical.steps).length) {
    throw noStepsError()
  }

  const { workout, thresholds } = prepareExport(prepared, options)

  const isPlannedByHand =
    options.exactTargets ||
    isIntervalsImport(options.structure) ||
    ['MANUAL_EDIT', 'TEMPLATE'].includes(canonical.source)

  switch (options.destination) {
    case 'intervals': {
      if (exerciseText && !hasBoth) {
        return [options.description?.trim(), exerciseText].filter(Boolean).join('\n\n')
      }
      const stepText = WorkoutConverter.toIntervalsICU({
        ...workout,
        exercises: undefined,
        type: options.type || undefined,
        keepPrimaryTarget: isPlannedByHand,
        keepOpenSteps: isPlannedByHand,
        exactTargets: options.exactTargets
      })
      // Our own editor reads steps only, and keeps the exercises that are stored.
      if (!hasBoth || options.exactTargets) return stepText
      return `${stepText}\n\n${exerciseText!.replace(/^\s*-\s+/gm, '').replace(/\*\*/g, '')}`
    }
    case 'garmin':
      return buildGarminTrainingPayload(
        {
          id: options.sourceId,
          title: options.title,
          description: options.description,
          type: options.type,
          durationSec: options.durationSec,
          distanceMeters: options.distanceMeters,
          steps: workout.steps
        },
        thresholds,
        { sourceId: options.sourceId }
      )
    case 'rouvy':
    case 'zwo':
      return WorkoutConverter.toZWO(workout)
    case 'fit':
      return WorkoutConverter.toFIT(workout)
    case 'mrc':
      return WorkoutConverter.toMRC(workout)
    case 'erg':
      return WorkoutConverter.toERG(workout)
    default:
      throw createError({ statusCode: 400, message: 'Unsupported export destination' })
  }
}

export function serializeCanonicalForIntervals(options: {
  title: string
  description: string
  type?: string | null
  ftp?: number | null
  structure: unknown
  zoneProfileSnapshot?: ZoneProfileSnapshot
  workout?: PlannedWorkoutExportSource | null
  liveSportSettings?: any | null
  liveUserFtp?: number | null
  exactTargets?: boolean
}) {
  return serializeCanonicalForProvider({
    destination: 'intervals',
    ...options
  }) as string
}

export function serializeCanonicalForGarmin(options: {
  title: string
  description: string
  type?: string | null
  structure: unknown
  zoneProfileSnapshot?: ZoneProfileSnapshot
  durationSec?: number | null
  distanceMeters?: number | null
  sourceId?: string | null
  workout?: PlannedWorkoutExportSource | null
  liveSportSettings?: any | null
  liveUserFtp?: number | null
}) {
  return serializeCanonicalForProvider({
    destination: 'garmin',
    ...options
  }) as Record<string, unknown>
}

export function serializeCanonicalDownload(options: {
  title: string
  description: string
  ftp?: number | null
  structure: unknown
  zoneProfileSnapshot?: ZoneProfileSnapshot
  format: 'zwo' | 'fit' | 'mrc' | 'erg'
  workout?: PlannedWorkoutExportSource | null
  liveSportSettings?: any | null
  liveUserFtp?: number | null
}) {
  return serializeCanonicalForProvider({
    destination: options.format,
    title: options.title,
    description: options.description,
    type: options.workout?.type,
    ftp: options.ftp,
    structure: options.structure,
    zoneProfileSnapshot: options.zoneProfileSnapshot,
    workout: options.workout,
    liveSportSettings: options.liveSportSettings,
    liveUserFtp: options.liveUserFtp
  })
}
