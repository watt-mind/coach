import { isMaxHeartRateUnit, withPlausibleHeartRateUnit } from '../../shared/heart-rate-units'
import {
  isLegacyPaceSpeed,
  isRunningCadenceFamily,
  resolveCadenceUnit,
  toCanonicalCadence
} from '../../server/utils/workout-analysis-facts'
import { formatStrengthWorkoutText } from '../../server/utils/strength-exercise-library'
import { weightToKg } from '../../server/utils/strength-intensity'
import { expandWallRests } from '../../shared/planned-wall-rests'
import { prescribedStepLength } from '../../shared/planned-step-distance'
import {
  plannedStepDurationSeconds,
  traversePlannedSteps
} from '../../shared/planned-step-traversal'

type AnyRecord = Record<string, any>

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function toNumber(value: unknown): number | null {
  if (value == null || value === '') return null
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return null
  return numeric
}

function formatDuration(secondsRaw: unknown): string {
  const seconds = toNumber(secondsRaw)
  if (!seconds || seconds <= 0) return 'Lap'
  const rounded = Math.round(seconds)
  const mins = Math.floor(rounded / 60)
  const secs = rounded % 60
  if (mins <= 0) return `${secs}s`
  if (secs === 0) return `${mins}m`
  return `${mins}m ${secs}s`
}

/** A distance is spelled out, because "100m" would read as minutes next to the durations. */
function formatStepLength(step: AnyRecord, seconds: number, workoutType?: string | null): string {
  const length = prescribedStepLength(step, workoutType)
  if (length.type !== 'distance') return formatDuration(seconds)
  const meters = `${Math.round(length.value)} meters`
  return seconds > 0 ? `${meters} (~${formatDuration(seconds)})` : meters
}

function isPowerUnits(units: string): boolean {
  const normalized = units.toLowerCase()
  return ['w', 'watt', 'watts', 'power'].some((token) => normalized.includes(token))
}

function isPercentUnits(units: string): boolean {
  const normalized = units.toLowerCase()
  return (
    normalized.includes('%') ||
    normalized.includes('pct') ||
    ['relative', 'ftp', 'lthr'].includes(normalized)
  )
}

function formatPercentOrRatio(value: number): string {
  if (value <= 2) return `${Math.round(value * 100)}%`
  return `${Math.round(value)}%`
}

function formatPowerTarget(target: any, ftp?: number | null): string | null {
  if (!target || typeof target !== 'object') return null
  const units = String(target.units || '').trim()
  const powerLabel = (value: number): string => {
    if (/zone/i.test(units)) return `Power zone ${value}`
    if (isPowerUnits(units)) {
      return `${Math.round(value)}W`
    }
    if (isPercentUnits(units) || value <= 2) {
      const pct = formatPercentOrRatio(value)
      if (isFiniteNumber(ftp) && ftp > 0) {
        const ratio = value <= 2 ? value : value / 100
        return `${pct} FTP (~${Math.round(ratio * ftp)}W)`
      }
      return `${pct} FTP`
    }
    return `${Math.round(value)}W`
  }

  if (target.range && typeof target.range === 'object') {
    const start = toNumber(target.range.start)
    const end = toNumber(target.range.end)
    if (start !== null && end !== null) {
      return `${powerLabel(start)} - ${powerLabel(end)}`
    }
  }

  const value = toNumber(target.value)
  if (value !== null) return powerLabel(value)
  return null
}

function formatHrTarget(target: any): string | null {
  if (!target || typeof target !== 'object') return null
  const units = String(target.units || '').trim()
  const hrLabel = (value: number): string => {
    if (/zone/i.test(units)) return `HR zone ${value}`
    if (isMaxHeartRateUnit(units)) return `${formatPercentOrRatio(value)} max HR`
    if (isPercentUnits(units) || (!units && value <= 2)) {
      return `${formatPercentOrRatio(value)} LTHR`
    }
    return `${Math.round(value)} bpm`
  }

  if (target.range && typeof target.range === 'object') {
    const start = toNumber(target.range.start)
    const end = toNumber(target.range.end)
    if (start !== null && end !== null) return `${hrLabel(start)} - ${hrLabel(end)}`
  }

  const value = toNumber(target.value)
  if (value !== null) return hrLabel(value)
  return null
}

function formatPaceTarget(target: any): string | null {
  if (!target || typeof target !== 'object') return null
  const units = String(target.units || '').trim()
  const paceLabel = (value: number): string => {
    if (isLegacyPaceSpeed(value, units)) return `${value} m/s`
    if (/zone/i.test(units)) return `Pace zone ${value}`
    if (
      isPercentUnits(units) ||
      /^(pace|threshold_pace|percentpace)$/i.test(units) ||
      (!units && value <= 2)
    )
      return `${formatPercentOrRatio(value)} threshold pace`
    return units ? `${value} ${units}` : String(value)
  }

  if (target.range && typeof target.range === 'object') {
    const start = toNumber(target.range.start)
    const end = toNumber(target.range.end)
    if (start !== null && end !== null) return `${paceLabel(start)} - ${paceLabel(end)}`
  }

  const value = toNumber(target.value)
  if (value !== null) return paceLabel(value)
  return null
}

function formatLegacyTarget(step: AnyRecord): string | null {
  const raw = toNumber(step.target_value)
  if (raw === null) return null
  if (String(step.target_type || '').toUpperCase() === 'POWER') return `${Math.round(raw)}W`
  return String(raw)
}

function extractTarget(step: AnyRecord, ftp?: number | null): string {
  const targets = new Map([
    ['power', formatPowerTarget(step.power, ftp)],
    ['heartRate', formatHrTarget(withPlausibleHeartRateUnit(step.heartRate || step.hr, step.type))],
    ['pace', formatPaceTarget(step.pace)],
    ['rpe', isFiniteNumber(step.rpe) ? `RPE ${step.rpe}` : null]
  ])
  return (
    targets.get(step.primaryTarget) ||
    [...targets.values()].find(Boolean) ||
    formatLegacyTarget(step) ||
    'N/A'
  )
}

function extractCadence(step: AnyRecord, workoutType?: string | null): string | null {
  const isRun = isRunningCadenceFamily(workoutType)
  const canonical = (value: number) => Math.round(toCanonicalCadence(value, isRun)!)
  const unit = resolveCadenceUnit(workoutType)

  const explicit = toNumber(step.cadence)
  if (explicit !== null && explicit > 0) return `${canonical(explicit)}${unit}`

  const cadenceValue = toNumber(step.cadence?.value)
  if (cadenceValue !== null && cadenceValue > 0) return `${canonical(cadenceValue)}${unit}`

  const start = toNumber(step.cadenceRange?.start ?? step.cadence?.start)
  const end = toNumber(step.cadenceRange?.end ?? step.cadence?.end)
  if (start !== null && end !== null && start > 0 && end > 0) {
    return `${canonical(start)}-${canonical(end)}${unit}`
  }

  return null
}

function extractTopLevelSteps(structuredWorkout: unknown): AnyRecord[] {
  if (Array.isArray(structuredWorkout))
    return structuredWorkout.filter((s) => s && typeof s === 'object')
  if (
    structuredWorkout &&
    typeof structuredWorkout === 'object' &&
    Array.isArray((structuredWorkout as AnyRecord).steps)
  ) {
    return (structuredWorkout as AnyRecord).steps
  }
  return []
}

/** Strength plans keep their exercises in blocks and have no steps of their own. */
/** A block with exercises, or a timed or annotated one without, such as a warm-up. */
const hasBlockContent = (block: any) =>
  Boolean(block?.steps?.length || block?.durationSec > 0 || block?.notes)

export function isStrengthStructure(structuredWorkout: any): boolean {
  return Boolean(
    structuredWorkout?.blocks?.some(hasBlockContent) || structuredWorkout?.exercises?.length
  )
}

/** Adds kilograms to weights in pounds, so that plan and execution compare in one unit. */
function withKilograms(text: string): string {
  return text.replace(
    /(-?\d+(?:[.,]\d+)?)(\s*-\s*(\d+(?:[.,]\d+)?))?\s*(?:lbs?|pounds?)(\/side)?(?![a-z])/gi,
    (weight, from, _rest, to, perSide = '') => {
      const kilograms = [from, to]
        .filter((value) => value !== undefined)
        .map((value) => signedKilograms(Number(value.replace(',', '.')), 'lb'))
      return `${weight} (${kilograms.join('-')} kg${perSide})`
    }
  )
}

/** The weight of an assisted exercise is negative: it is taken off the body weight. */
function signedKilograms(weight: number, unit: string): number | null {
  const kilograms = weightToKg(Math.abs(weight), unit)
  return kilograms === null ? null : Math.round(Math.sign(weight) * kilograms * 10) / 10
}

function formatStrengthPlan(structuredWorkout: any): string {
  const blocks = (structuredWorkout.blocks || []).filter(hasBlockContent)
  const hasBlockExercises = blocks.some((block: any) => block.steps?.length)
  if (!blocks.length || (!hasBlockExercises && structuredWorkout.exercises?.length)) {
    return withKilograms(formatStrengthWorkoutText(structuredWorkout))
  }
  return blocks
    .map((block: any) => {
      const isGrouped = block.type === 'superset' || block.type === 'circuit'
      const title = [
        block.title || 'Block',
        isGrouped && `${block.type}: one set of each exercise in turn`,
        block.type === 'warmup' && 'warm-up',
        block.durationSec > 0 && formatDuration(block.durationSec)
      ].filter(Boolean)
      const exercises = formatStrengthWorkoutText({ exercises: block.steps })
      const note = block.notes ? `Note: ${block.notes}\n` : ''
      return `${title.join(' | ')}\n${note}${withKilograms(exercises)}`.trimEnd()
    })
    .join('\n\n')
}

/** The exercises an athlete recorded, set by set. */
export function formatCompletedExercisesForPrompt(exercises: any[] | null | undefined): string {
  if (!exercises?.length) return 'N/A'
  const supersets = [...new Set(exercises.map(({ supersetId }) => supersetId).filter(Boolean))]

  return exercises
    .map(({ exercise, supersetId, notes, sets }) => {
      const superset = supersetId ? ` (superset ${supersets.indexOf(supersetId) + 1})` : ''
      const lines = [`- **${exercise?.title || 'Exercise'}**${superset}`]
      if (notes) lines.push(`  - Note: ${notes.replace(/\s*\n\s*/g, ' ')}`)
      for (const [index, set] of (sets || []).entries()) {
        const type = set.type && set.type !== 'NORMAL' ? ` [${set.type}]` : ''
        const details = [
          set.reps != null && `${set.reps} reps`,
          set.weight != null && withKilograms(`@ ${set.weight} ${set.weightUnit || 'kg'}`),
          set.distanceMeters && `${set.distanceMeters} meters`,
          set.durationSec && formatDuration(set.durationSec),
          set.rpe != null && `RPE ${set.rpe}`
        ].filter(Boolean)
        lines.push(`  - Set ${index + 1}${type}: ${details.join(', ') || 'no values recorded'}`)
      }
      return lines.join('\n')
    })
    .join('\n')
}

/**
 * Adherence facts skip steps without a time or a distance and know nothing of the rests at the wall,
 * so neither takes a number.
 */
function markNumberedSteps(step: any): any {
  if (!step || typeof step !== 'object') return step
  if (step.steps?.length) return { ...step, steps: step.steps.map(markNumberedSteps) }
  const isNumbered = plannedStepDurationSeconds(step) > 0 || Number(step.distance) > 0
  return { ...step, isNumbered }
}

export function formatStructuredPlanForPrompt(
  structuredWorkout: unknown,
  options: {
    ftp?: number | null
    thresholdPace?: number | null
    workoutType?: string | null
  } = {}
): string {
  if (isStrengthStructure(structuredWorkout)) return formatStrengthPlan(structuredWorkout)

  const steps = extractTopLevelSteps(structuredWorkout)
  if (!steps.length) return 'N/A'

  const flattened = traversePlannedSteps(
    expandWallRests(steps.map(markNumberedSteps), { thresholdPace: options.thresholdPace })
  )
  if (!flattened.length) return 'N/A'

  let stepNumber = 0
  return flattened
    .map((row) => {
      const indent = '  '.repeat(row.depth)
      if (row.kind === 'repeat') return `${indent}repeat x${row.reps}:`

      const { step } = row
      const seconds = plannedStepDurationSeconds(step)
      const label = step.isNumbered ? `Step ${++stepNumber}` : '-'
      const type = step.type || 'Interval'
      const target = extractTarget(step, options.ftp)
      const cadence = extractCadence(step, options.workoutType)
      return `${indent}${label} [${type}]: ${formatStepLength(step, seconds, options.workoutType)} @ ${target}${cadence ? ` | cadence ${cadence}` : ''}`
    })
    .join('\n')
}
