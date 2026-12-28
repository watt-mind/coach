import { createHash } from 'node:crypto'
import { prescribedStepLength } from '../../shared/planned-step-distance'
import { plannedStepReps } from '../../shared/planned-step-traversal'
import { resolveStepsForDevice } from './canonical-workout-serializer'
import {
  mapSportToGarmin,
  rankedStepTargets,
  type GarminMetricCandidate,
  type GarminTargetThresholds
} from './garmin-push'
import { hasNoDuration } from './planned-workout-kind'
import type { PlannedWorkoutExportSource } from './workout-export-settings'

export type WatchActivity =
  | 'running'
  | 'cycling'
  | 'swimming'
  | 'walking'
  | 'hiking'
  | 'strength'
  | 'yoga'
  | 'pilates'
  | 'other'

export type WatchGoal = { type: 'time' | 'distance' | 'open'; value: number }

/** Watts, bpm, m/s or rpm. `low` is always below `high`. */
export type WatchTarget = {
  metric: 'power' | 'heartRate' | 'speed' | 'cadence'
  low: number
  high: number
}

export type WatchStep = {
  purpose: 'work' | 'recovery'
  name: string | null
  goal: WatchGoal
  /** Best first: a device that can't use the first one takes the next. */
  targets: WatchTarget[]
}

export type WatchBlock = { iterations: number; steps: WatchStep[] }

export type WatchWorkout = {
  id: string
  /** Changes when anything the watch shows changes. */
  revision: string
  date: string
  title: string
  activity: WatchActivity
  openWater?: boolean
  indoor: boolean
  /** Length of the whole session, for workouts without steps. */
  goal: WatchGoal
  warmup: WatchStep | null
  blocks: WatchBlock[]
  cooldown: WatchStep | null
}

export type WatchWorkoutSource = PlannedWorkoutExportSource & {
  id: string
  date: Date
  title: string
  description?: string | null
  type?: string | null
  category?: string | null
  durationSec?: number | null
  distanceMeters?: number | null
}

const METRICS: Record<GarminMetricCandidate['kind'], WatchTarget['metric']> = {
  POWER: 'power',
  HEART_RATE: 'heartRate',
  PACE: 'speed',
  CADENCE: 'cadence'
}

/** Half the width of the band around a target planned as one number. The watch needs a range. */
const TOLERANCE: Record<WatchTarget['metric'], (value: number) => number> = {
  power: (value) => value * 0.05,
  heartRate: () => 3,
  speed: (value) => value * 0.03,
  cadence: () => 5
}

/** Low end of a range that starts at zero, as zone 1 does. The watch needs one above zero. */
const LOWEST: Record<WatchTarget['metric'], number> = {
  power: 1,
  heartRate: 1,
  speed: 0.1,
  cadence: 1
}

function watchActivity(type: string | null | undefined): WatchActivity {
  const lower = String(type || '').toLowerCase()
  if (lower.includes('walk')) return 'walking'
  if (lower.includes('hik')) return 'hiking'
  // The watch list has no skiing, and `VirtualSki` must not count as a virtual ride
  if (lower.includes('ski')) return 'other'
  switch (mapSportToGarmin(String(type || ''))) {
    case 'RUNNING':
      return 'running'
    case 'CYCLING':
      return 'cycling'
    case 'LAP_SWIMMING':
      return 'swimming'
    case 'STRENGTH_TRAINING':
      return 'strength'
    case 'YOGA':
      return 'yoga'
    case 'PILATES':
      return 'pilates'
    default:
      return 'other'
  }
}

function toWatchTarget(candidate: GarminMetricCandidate): WatchTarget | null {
  const metric = METRICS[candidate.kind]
  const start = Number(candidate.targetValueLow ?? candidate.targetValue)
  const end = Number(candidate.targetValueHigh ?? candidate.targetValue)
  if (!(Math.min(start, end) >= 0) || !(Math.max(start, end) > 0)) return null

  const digits = metric === 'speed' ? 1000 : 1
  const round = (value: number) => Math.round(value * digits) / digits
  let low = round(Math.min(start, end)) || LOWEST[metric]
  let high = round(Math.max(start, end))
  if (low === high) {
    const margin = TOLERANCE[metric](low)
    low = round(low - margin)
    high = round(high + margin)
  }
  return low > 0 && low < high ? { metric, low, high } : null
}

type StepRole = 'warmup' | 'cooldown' | 'recovery' | 'work'

function stepRole(step: any): StepRole {
  const type = String(step?.type || '').toLowerCase()
  if (type.includes('warm')) return 'warmup'
  if (type.includes('cool')) return 'cooldown'
  return type.includes('recover') || type.includes('rest') ? 'recovery' : 'work'
}

type RoleStep = WatchStep & { role: StepRole }
type RoleBlock = { iterations: number; steps: RoleStep[] }

function toRoleStep(
  step: any,
  type: string | null | undefined,
  thresholds: GarminTargetThresholds
): RoleStep {
  const role = stepRole(step)
  const sport = mapSportToGarmin(String(type || ''))
  const targets = rankedStepTargets(step, sport, thresholds)
    // Steps per minute are planned per leg by some sources and for both by others.
    .filter((candidate) => candidate.kind !== 'CADENCE' || sport === 'CYCLING')
    .map(toWatchTarget)
    .filter((target): target is WatchTarget => target !== null)

  const name = String(step?.name || '').trim()
  const rpe = Number(step?.rpe)
  const effort = targets.length === 0 && rpe > 0 ? `RPE ${rpe}` : ''
  return {
    role,
    purpose: role === 'recovery' ? 'recovery' : 'work',
    name: [name, effort].filter(Boolean).join(' · ') || null,
    goal: prescribedStepLength(step, type),
    targets
  }
}

/**
 * The watch knows blocks of steps that repeat, but no repeats inside repeats. An outer repeat is
 * therefore written out, and steps that run once are collected in blocks of their own.
 */
function toBlocks(nodes: any[], toStep: (step: any) => RoleStep[]): RoleBlock[] {
  const blocks: RoleBlock[] = []
  const add = (block: RoleBlock) => {
    const last = blocks.at(-1)
    if (block.iterations === 1 && last?.iterations === 1) last.steps.push(...block.steps)
    else if (block.steps.length > 0) blocks.push({ ...block, steps: [...block.steps] })
  }

  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue
    const reps = plannedStepReps(node)
    const children = Array.isArray(node.steps) ? node.steps.filter(Boolean) : []
    if (children.length === 0) {
      add({ iterations: reps, steps: toStep(node) })
      continue
    }
    const inner = toBlocks(children, toStep)
    const only = inner.length === 1 ? inner[0]! : null
    if (only && (only.iterations === 1 || reps === 1)) {
      add({ iterations: only.iterations * reps, steps: only.steps })
    } else {
      for (let rep = 0; rep < reps; rep++) inner.forEach(add)
    }
  }
  return blocks
}

const withoutRole = ({ role: _role, ...step }: RoleStep): WatchStep => step

/** Takes the first warm-up and the last cool-down out of the blocks: the watch shows them apart. */
function splitWarmupAndCooldown(blocks: RoleBlock[]) {
  const stepCount = () => blocks.reduce((sum, block) => sum + block.steps.length, 0)
  let warmup: RoleStep | null = null
  let cooldown: RoleStep | null = null

  const first = blocks[0]
  if (first?.iterations === 1 && first.steps[0]?.role === 'warmup' && stepCount() > 1) {
    warmup = first.steps.shift()!
  }
  const last = blocks.at(-1)
  if (last?.iterations === 1 && last.steps.at(-1)?.role === 'cooldown' && stepCount() > 1) {
    cooldown = last.steps.pop()!
  }

  return {
    warmup: warmup && withoutRole(warmup),
    blocks: blocks
      .filter((block) => block.steps.length > 0)
      .map(({ iterations, steps }) => ({ iterations, steps: steps.map(withoutRole) })),
    cooldown: cooldown && withoutRole(cooldown)
  }
}

function sessionGoal(workout: WatchWorkoutSource): WatchGoal {
  const seconds = Number(workout.durationSec) || 0
  const meters = Number(workout.distanceMeters) || 0
  if (seconds > 0) return { type: 'time', value: seconds }
  if (meters > 0) return { type: 'distance', value: meters }
  return { type: 'open', value: 0 }
}

/** Without usable steps the workout still goes to the watch, as one block with the whole goal. */
function watchBlocks(
  workout: WatchWorkoutSource,
  settings: { liveSportSettings?: any | null; liveUserFtp?: number | null }
) {
  const none = { warmup: null, blocks: [], cooldown: null }
  if (!workout.structuredWorkout) return none
  try {
    const { steps, thresholds } = resolveStepsForDevice({
      title: workout.title,
      description: workout.description || '',
      type: workout.type,
      structure: workout.structuredWorkout,
      zoneProfileSnapshot: (workout.structuredWorkout as any)?.zoneProfileSnapshot,
      workout,
      ...settings
    })
    let extraSteps = 40
    return splitWarmupAndCooldown(
      toBlocks(steps, (step) => {
        const original = toRoleStep(step, workout.type, thresholds)
        // The watch takes one step each to warm up and to cool down.
        if (original.role === 'warmup' || original.role === 'cooldown') return [original]
        const metric = original.targets[0]?.metric
        const key = metric === 'speed' ? 'pace' : metric
        const target = key && step[key]
        const { type, value } = original.goal
        if (!key || !target?.ramp || !target.range || type === 'open') return [original]
        const { start, end } = target.range
        const count = Math.min(5, extraSteps + 1, Math.floor(value / (type === 'time' ? 15 : 25)))
        if (count < 2 || !Number.isFinite(start) || !Number.isFinite(end) || start === end)
          return [original]
        extraSteps -= count - 1
        return Array.from({ length: count }, (_, i) => {
          const part = toRoleStep(
            {
              ...step,
              [key]: {
                ...target,
                range: undefined,
                ramp: false,
                value: start + ((end - start) * (i + 0.5)) / count
              }
            },
            workout.type,
            thresholds
          )
          const boundary = (j: number) => (j === count ? value : Math.round((value * j) / count))
          return { ...part, goal: { type, value: boundary(i + 1) - boundary(i) } }
        })
      })
    )
  } catch {
    return none
  }
}

/** A planned workout in the shape of the Workout app on Apple Watch. Null for rest and notes. */
export function buildWatchWorkout(
  workout: WatchWorkoutSource,
  settings: { liveSportSettings?: any | null; liveUserFtp?: number | null } = {}
): WatchWorkout | null {
  if (hasNoDuration(workout)) return null

  const content = {
    date: workout.date.toISOString().slice(0, 10),
    title: workout.title,
    activity: watchActivity(workout.type),
    ...(/open[ _-]?water.*swim/i.test(workout.type || '') ? { openWater: true } : {}),
    indoor: /virtual|indoor|treadmill/i.test(workout.type || ''),
    goal: sessionGoal(workout),
    ...watchBlocks(workout, settings)
  }
  const revision = createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 16)
  return { id: workout.id, revision, ...content }
}
