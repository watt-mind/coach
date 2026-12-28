import { plannedStepReps } from '../../shared/planned-step-traversal'
import { markImportedLengths, prescribedStepLength } from '../../shared/planned-step-distance'
import { paceToMps } from '../../shared/structured-workout-contract'
import { isMaxHeartRateUnit } from '../../shared/heart-rate-units'
import { formatStrengthWorkoutText } from '../../server/utils/strength-exercise-library'

/** As much of a prompt as a previous draft takes in a corrective retry. */
export const CURRENT_PRESCRIPTION_MAX_CHARS = 12_000
const CAPPED_END_CHARS = 2_000
const LONGEST_REPEATED_PATTERN = 4

type Metric = 'power' | 'heartRate' | 'pace' | 'rpe'

const oneLine = (value: unknown) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()

const round = (value: number, digits = 0) => Number(value.toFixed(digits))

function formatClock(seconds: number) {
  const total = Math.round(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function formatLength(seconds: number) {
  const total = Math.round(seconds)
  if (total < 60) return `${total}s`
  return total % 60 ? `${Math.floor(total / 60)}m${total % 60}s` : `${total / 60}m`
}

/** The ends of a range in their stored order, which gives the direction of a ramp. */
function targetValues(target: any): number[] {
  const values = target.range ? [target.range.start, target.range.end] : [target.value]
  return values.map(Number).filter((value) => Number.isFinite(value) && value > 0)
}

function joinValues(values: string[], ramp: unknown) {
  if (values.length > 1 && values[0] === values[1]) return values[0]!
  return values.join(ramp ? ' to ' : '-')
}

function formatShare(values: number[], ramp: unknown) {
  return `${joinValues(
    values.map((value) => String(round(value <= 3 ? value * 100 : value, 1))),
    ramp
  )}%`
}

function formatPace(target: any, values: number[]): string {
  const units = String(target.units || '').toLowerCase()
  if (units.includes('zone')) return `pace zone ${joinValues(values.map(String), target.ramp)}`
  const speeds = values.map((value) => paceToMps(value, units))
  if (speeds.some((speed) => speed === null)) {
    return `pace ${formatShare(values, target.ramp)} of threshold pace`
  }
  // Decimal minutes are what the answer is written in, the clock time is how it reads.
  const perKm = speeds.map((speed) => 1000 / speed!)
  const decimal = joinValues(
    perKm.map((seconds) => (seconds / 60).toFixed(2)),
    target.ramp
  )
  const clock = joinValues(perKm.map(formatClock), target.ramp)
  const share = target.relativeToThreshold
  const relative = share
    ? `, ${formatShare([share.min, share.max], target.ramp)} of threshold pace`
    : ''
  return `pace ${decimal} /km (${clock}/km${relative})`
}

function formatTarget(step: any, metric: Metric): string | null {
  if (metric === 'rpe') return typeof step.rpe === 'number' ? `RPE ${step.rpe}` : null
  // Imported steps can name the heart rate `hr`, or give a bare number.
  let target = metric === 'heartRate' ? (step.heartRate ?? step.hr) : step[metric]
  if (typeof target === 'number') target = { value: target }
  if (!target || typeof target !== 'object') return null
  if (target.unresolved && target.raw) target = target.raw
  const values = targetValues(target)
  if (!values.length) return null

  const ramp = target.ramp ? 'ramp ' : ''
  const units = String(target.units || '').toLowerCase()
  const asStored = () => joinValues(values.map(String), target.ramp)

  if (metric === 'pace') return `${ramp}${formatPace(target, values)}`
  if (units.includes('zone')) {
    return `${ramp}${metric === 'power' ? 'power' : 'HR'} zone ${asStored()}`
  }
  if (metric === 'power') {
    if (units === 'w' || units === 'watts' || (!units && values[0]! > 3)) {
      return `${ramp}${joinValues(
        values.map((value) => String(Math.round(value))),
        target.ramp
      )} W`
    }
    return `${ramp}${formatShare(values, target.ramp)} FTP`
  }
  if (units === 'bpm' || (!units && values[0]! > 3)) return `${ramp}HR ${asStored()} bpm`
  const reference = isMaxHeartRateUnit(units) ? 'max HR' : 'LTHR'
  return `${ramp}HR ${formatShare(values, target.ramp)} ${reference}`
}

function formatCadence(step: any): string | null {
  const range = step.cadenceRange || (typeof step.cadence === 'object' ? step.cadence : null)
  if (range?.start && range?.end) return `cadence ${range.start}-${range.end}`
  const value = Number(range?.value ?? step.cadence)
  return value > 0 ? `cadence ${value}` : null
}

type FormatOptions = { withNames: boolean; workoutType?: string | null }

/** Only the length that was planned: the other one is an estimate, which an adjustment changes. */
function formatPlannedLength(step: any, workoutType?: string | null): string {
  const seconds = Number(step.durationSeconds || step.duration) || 0
  const { type, value } = prescribedStepLength(step, workoutType)
  if (type === 'open') return 'no set length'
  if (type === 'time') return formatLength(value)
  return `${Math.round(value)} m${seconds > 0 ? ` (about ${formatLength(seconds)})` : ''}`
}

function formatStep(step: any, { withNames, workoutType }: FormatOptions): string {
  const isContainer = Array.isArray(step.steps) && step.steps.length > 0
  const reps = plannedStepReps(step)
  const name = withNames && step.name ? `"${oneLine(step.name)}"` : null
  const head = [reps > 1 ? `${reps}x` : null, step.type || (isContainer ? 'Set' : 'Step'), name]
    .filter(Boolean)
    .join(' ')
  if (isContainer) {
    return `${head}${step.restSeconds > 0 ? ` | rest ${step.restSeconds}s after each round` : ''}:`
  }

  const metrics: Metric[] = ['power', 'heartRate', 'pace', 'rpe']
  if (metrics.includes(step.primaryTarget)) {
    metrics.sort((a, b) => Number(b === step.primaryTarget) - Number(a === step.primaryTarget))
  }

  return [
    head,
    formatPlannedLength(step, workoutType),
    ...metrics.map((metric) => formatTarget(step, metric)),
    formatCadence(step),
    step.stroke && oneLine(step.stroke),
    step.equipment?.length && `equipment ${step.equipment.map(oneLine).join('+')}`,
    step.restSeconds > 0 && `rest ${step.restSeconds}s`,
    step.sendoffSeconds > 0 && `send-off ${step.sendoffSeconds}s`,
    step.targetSplit && `target split ${oneLine(step.targetSplit)}`,
    step.cssPercent > 0 && `CSS ${step.cssPercent}`
  ]
    .filter(Boolean)
    .join(' | ')
}

const indent = (lines: string[]) => lines.map((line) => `  ${line}`)

/** Writes a run of identical steps, or of an identical group of steps, only once. */
function collapseRepeats(chunks: string[][]): string[] {
  const keys = chunks.map((chunk) => chunk.join('\n'))
  const lines: string[] = []
  let index = 0
  while (index < chunks.length) {
    let size = 1
    let times = 1
    for (let length = 1; length <= LONGEST_REPEATED_PATTERN; length++) {
      let count = 1
      while (
        index + (count + 1) * length <= keys.length &&
        keys
          .slice(index + count * length, index + (count + 1) * length)
          .every((key, offset) => key === keys[index + offset])
      ) {
        count++
      }
      if (count > 1 && count * length > size * times) {
        size = length
        times = count
      }
    }
    const pattern = chunks.slice(index, index + size).flat()
    if (times > 1) lines.push(`${times} times in a row:`, ...indent(pattern))
    else lines.push(...pattern)
    index += size * times
  }
  return lines
}

function formatSteps(steps: any[], options: FormatOptions): string[] {
  return collapseRepeats(
    steps
      .filter((step) => step && typeof step === 'object')
      .map((step) => [
        `- ${formatStep(step, options)}`,
        ...(Array.isArray(step.steps) ? indent(formatSteps(step.steps, options)) : [])
      ])
  )
}

function formatStrength(structure: any): string[] {
  const blocks: any[] = Array.isArray(structure.blocks) ? structure.blocks : []
  if (!blocks.some((block) => block?.steps?.length)) {
    const text = formatStrengthWorkoutText({ exercises: structure.exercises })
    return text ? text.split('\n').filter(Boolean) : []
  }
  return blocks.flatMap((block) => [
    [
      `Block "${oneLine(block.title)}"`,
      block.type && `(${block.type})`,
      block.durationSec && formatLength(block.durationSec),
      block.notes && `note: ${oneLine(block.notes)}`
    ]
      .filter(Boolean)
      .join(' '),
    // The block is named above, so only its exercises are written here.
    ...formatStrengthWorkoutText({ exercises: block.steps }).split('\n').filter(Boolean)
  ])
}

function capLines(lines: string[], maxChars: number) {
  const text = lines.join('\n')
  if (text.length <= maxChars) return text
  const start = text.slice(0, maxChars - CAPPED_END_CHARS)
  const end = text.slice(-CAPPED_END_CHARS)
  return [
    start.slice(0, start.lastIndexOf('\n')),
    '(middle of a very long workout not shown)',
    end.slice(end.indexOf('\n') + 1)
  ].join('\n')
}

/** Everything a stored workout prescribes, compact enough to be part of a prompt. */
export function formatCurrentPrescription(stored: any, workoutType?: string | null): string {
  if (!stored || typeof stored !== 'object') return 'None.'
  const structure = markImportedLengths(stored)

  const build = (withNames: boolean) => {
    const hasExercises = structure.blocks?.length || structure.exercises?.length
    const lines = hasExercises
      ? formatStrength(structure)
      : formatSteps(Array.isArray(structure.steps) ? structure.steps : [], {
          withNames,
          workoutType
        })
    const description = oneLine(structure.description)
    return [...(description ? [`Overall description: ${description}`] : []), ...lines]
  }

  let lines = build(true)
  if (lines.join('\n').length > CURRENT_PRESCRIPTION_MAX_CHARS) lines = build(false)
  return capLines(lines, CURRENT_PRESCRIPTION_MAX_CHARS) || 'None.'
}
