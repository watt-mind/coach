import { isRestWeek } from '../../../shared/rest-week'
import { sportFamily } from '../../../shared/sport-family'
import { estimateTssFromWorkoutType } from '../planned-tss'
import { agreeingTss } from './session-intensity'
import { titleWithoutAmounts, withoutAmounts } from './session-text'
import { TSS_PER_HOUR } from './week-targets'

/**
 * Validation and deterministic clamping for AI-generated training block weeks.
 *
 * The block generator prompts Gemini with per-week volume targets, but the model
 * sometimes schedules far more than requested (e.g. filling every availability
 * slot every day). These helpers verify the generated schedule against the
 * wizard-defined week targets and, as a last resort, scale it down so a week can
 * never be persisted at a multiple of what the athlete asked for. (CW-316)
 */

export interface GeneratedBlockWorkout {
  dayOfWeek: number
  title?: string
  description?: string
  type: string
  durationMinutes?: number
  tssEstimate?: number
  intensity?: string
  distanceMeters?: number | null
  reasoningText?: string
}

export interface GeneratedBlockWeek {
  weekNumber: number
  focus_key?: string
  focus_label?: string
  explanation?: string
  volumeTargetMinutes?: number
  workouts?: GeneratedBlockWorkout[]
}

export interface WeekVolumeTarget {
  weekNumber: number
  volumeTargetMinutes: number | null
  /** When set, the week's summed TSS is checked against it as well. */
  tssTarget?: number | null
  isRecovery?: boolean
  /** UTC days (0=Sun..6=Sat) that can actually receive workouts. When set, workouts on other days are ignored (they are dropped at insert time anyway). */
  allowedDaysOfWeek?: number[]
  /** What sessions that stay on the calendar already take of the targets. */
  lockedMinutes?: number
  lockedTss?: number
  /** What training beside the plan takes of them, see `countExtraLoad`. */
  extraMinutes?: number
  extraTss?: number
  /** Rest days alone are a valid answer, because the athlete can have asked for them or few days are left. */
  allowsRest?: boolean
  /** An ill or worn-out athlete: a week without any session is a full answer. */
  isRestFine?: boolean
  /** Limits that no answer may exceed, see `generatedWeekLimits`. Unlike targets, they may stay unused. */
  maxMinutes?: number
  maxTss?: number
  maxRunMinutes?: number
  /** Days whose session the athlete asked for: next to `maxMinutes` and `maxTss`, the others give way. */
  requestedDaysOfWeek?: number[]
}

export interface BlockVolumeViolation {
  weekNumber: number
  kind: 'over_volume' | 'over_tss' | 'invalid_duration' | 'long_run'
  message: string
}

/** A week is rejected when its scheduled minutes exceed target * VOLUME_TOLERANCE. */
export const VOLUME_TOLERANCE = 1.2
/** When clamping, scale down to target * CLAMP_RATIO. */
export const CLAMP_RATIO = 1.1
/**
 * Week targets assume a fixed TSS per hour, so an intense week may well exceed its TSS target
 * within its volume. Only a load far beyond the target is rejected, and scaled to this limit.
 */
export const TSS_TOLERANCE = 1.5
export const MIN_WORKOUT_MINUTES = 15
export const MAX_WORKOUT_MINUTES = 420
/** Training beside the plan leaves at least this share of what the plan has for the open days. */
export const MIN_REMAINING_SHARE = 0.4
/** With no more free days than this, a week can be as light as it wants. */
export const FEW_FREE_DAYS = 2
/** Below this share of the load that its free days can take, an answer is no complete week. */
const MIN_COMPLETE_SHARE = 0.25

/** 15 minutes at 100 TSS an hour, the most that an athlete can hold for that long. */
export const SHORTEST_HARD_SESSION_TSS = 25

const REST_TYPES = new Set(['Rest'])

function isRest(workout: GeneratedBlockWorkout): boolean {
  return REST_TYPES.has(workout.type)
}

function countsForWeek(workout: GeneratedBlockWorkout, target: WeekVolumeTarget): boolean {
  if (isRest(workout)) return false
  if (target.allowedDaysOfWeek && !target.allowedDaysOfWeek.includes(workout.dayOfWeek)) {
    return false
  }
  return true
}

/** The longest that this session may be. */
const maxMinutesOf = (workout: GeneratedBlockWorkout, { maxRunMinutes }: WeekVolumeTarget) =>
  maxRunMinutes && sportFamily(workout.type) === 'Run'
    ? Math.min(maxRunMinutes, MAX_WORKOUT_MINUTES)
    : MAX_WORKOUT_MINUTES

/** More than anyone can hold, even for a quarter of an hour: such a load is a mistake. */
const MAX_TSS_PER_HOUR = 150

/** A session that the limits of the week leave as it is. Targets know no such sessions. */
const isRequested = (workout: GeneratedBlockWorkout, target: WeekVolumeTarget) =>
  !target.volumeTargetMinutes &&
  !target.tssTarget &&
  Boolean(target.requestedDaysOfWeek?.includes(workout.dayOfWeek)) &&
  scheduledLoad(workout) <= ((workout.durationMinutes || 0) / 60) * MAX_TSS_PER_HOUR

/** What the week is shortened to when it exceeds `limit`, from its target or else its limit. */
function minutesBudget({ volumeTargetMinutes, maxMinutes }: WeekVolumeTarget) {
  if (volumeTargetMinutes && volumeTargetMinutes > 0) {
    return { aim: volumeTargetMinutes * CLAMP_RATIO, limit: volumeTargetMinutes * VOLUME_TOLERANCE }
  }
  return maxMinutes ? { aim: maxMinutes, limit: maxMinutes } : null
}
const tssLimit = ({ tssTarget, maxTss }: WeekVolumeTarget) =>
  tssTarget ? tssTarget * TSS_TOLERANCE : maxTss || null

const takenMinutes = (target: WeekVolumeTarget) =>
  (target.lockedMinutes || 0) + (target.extraMinutes || 0)
const takenTss = (target: WeekVolumeTarget) => (target.lockedTss || 0) + (target.extraTss || 0)

export function weekScheduledMinutes(week: GeneratedBlockWeek, target: WeekVolumeTarget): number {
  return (week.workouts || [])
    .filter((w) => countsForWeek(w, target))
    .reduce((sum, w) => sum + (w.durationMinutes || 0), takenMinutes(target))
}

const scheduledLoad = (workout: GeneratedBlockWorkout) =>
  workout.tssEstimate ?? estimateTssFromWorkoutType(workout.durationMinutes ?? 0, workout.type)

export function weekScheduledTss(week: GeneratedBlockWeek, target: WeekVolumeTarget): number {
  return (week.workouts || [])
    .filter((w) => countsForWeek(w, target))
    .reduce((sum, w) => sum + scheduledLoad(w), takenTss(target))
}

/** The part of the training beside the plan that counts, so that the open days keep key sessions. */
export function countExtraLoad(planned: number | null, locked: number, extra: number): number {
  const remaining = Math.max(0, (planned || 0) - locked)
  return Math.round(Math.min(extra, remaining * (1 - MIN_REMAINING_SHARE)))
}

/**
 * The same next to a limit, which counts the training in full. Only a short easy session (`reserve`)
 * stays possible, so that one long day doesn't end the week.
 */
export function countExtraToLimit(limit: number, locked: number, extra: number, reserve: number) {
  return Math.round(Math.min(extra, Math.max(0, limit - locked - reserve)))
}
export const LIMIT_RESERVE = { minutes: 60, tss: 50 }

/**
 * Whether the locked sessions alone come to the week's target, or leave no room for the shortest
 * session, which the clamp would then take out.
 */
export function isCoveredByLocked(target: WeekVolumeTarget): boolean {
  const { volumeTargetMinutes, tssTarget, lockedMinutes, lockedTss } = target
  if (!volumeTargetMinutes && !tssTarget) {
    const { maxMinutes = Infinity, maxTss = Infinity } = target
    return (
      takenMinutes(target) + MIN_WORKOUT_MINUTES > maxMinutes ||
      takenTss(target) + (MIN_WORKOUT_MINUTES / 60) * TSS_PER_HOUR > maxTss
    )
  }
  const shortestTss = (MIN_WORKOUT_MINUTES / 60) * TSS_PER_HOUR
  if (tssTarget && lockedTss && lockedTss + shortestTss > tssTarget * TSS_TOLERANCE) return true
  if (
    volumeTargetMinutes &&
    lockedMinutes &&
    lockedMinutes + MIN_WORKOUT_MINUTES > volumeTargetMinutes * VOLUME_TOLERANCE
  ) {
    return true
  }
  if (volumeTargetMinutes) return (lockedMinutes || 0) * VOLUME_TOLERANCE >= volumeTargetMinutes
  return Boolean(tssTarget) && (lockedTss || 0) * VOLUME_TOLERANCE >= tssTarget!
}

/** Whether a week that should have training got none, so that it can't replace what is planned. */
export function lacksSessions(week: GeneratedBlockWeek, target: WeekVolumeTarget): boolean {
  const { volumeTargetMinutes, tssTarget, allowedDaysOfWeek, allowsRest } = target
  if (isRestWeek({ volumeTargetMinutes, tssTarget: tssTarget ?? null })) return false
  if (target.isRestFine && Array.isArray(week.workouts)) return false
  if (isCoveredByLocked(target) || allowedDaysOfWeek?.length === 0) return false
  // Without a target, nothing asks for sessions where rest is a valid answer.
  const hasTarget = Boolean(volumeTargetMinutes || tssTarget)
  const hasFewDays = (allowedDaysOfWeek?.length ?? 7) <= FEW_FREE_DAYS
  if (!hasTarget && (allowsRest || hasFewDays)) return false
  return !(week.workouts || []).some(
    (w) =>
      countsForWeek(w, target) ||
      (allowsRest && isRest(w) && (allowedDaysOfWeek?.includes(w.dayOfWeek) ?? true))
  )
}

/**
 * Whether the locked sessions of a week with targets leave too little load for a short hard session,
 * so that the clamp can have taken out all new ones.
 */
export function leavesNoRoomForLoad(target: WeekVolumeTarget): boolean {
  const limit = tssLimit(target)
  return Boolean(limit) && limit! - takenTss(target) < SHORTEST_HARD_SESSION_TSS
}

/**
 * Whether the new sessions stay far below what is left of the week's target. Days that are over or
 * closed take their share with them, and so does a day with little time (`availableMinutes`).
 */
export function isFarBelowTarget(
  week: GeneratedBlockWeek,
  target: WeekVolumeTarget,
  availableMinutes = Infinity
): boolean {
  if (isCoveredByLocked(target)) return false
  const freeShare = Math.min(1, (target.allowedDaysOfWeek?.length ?? 7) / 7)
  const isLow = (planned: number, taken: number, scheduled: number, available: number) =>
    scheduled - taken <
    Math.min(planned - taken, planned * freeShare, available) * MIN_COMPLETE_SHARE
  if (target.volumeTargetMinutes) {
    const scheduled = weekScheduledMinutes(week, target)
    // Hard sessions that are locked, or a low TSS target, leave less time than the volume says.
    const minutesForTss = target.tssTarget
      ? (Math.max(0, target.tssTarget * TSS_TOLERANCE - takenTss(target)) / TSS_PER_HOUR) * 60
      : Infinity
    const available = Math.min(availableMinutes, minutesForTss)
    return isLow(target.volumeTargetMinutes, takenMinutes(target), scheduled, available)
  }
  // The TSS of a session is optional in an answer.
  if (!target.tssTarget || !week.workouts?.some((w) => w.tssEstimate)) return false
  return isLow(target.tssTarget, takenTss(target), weekScheduledTss(week, target), Infinity)
}

export function validateGeneratedBlockWeeks(
  weeks: GeneratedBlockWeek[],
  targets: WeekVolumeTarget[]
): BlockVolumeViolation[] {
  const violations: BlockVolumeViolation[] = []

  for (const week of weeks) {
    const target = targets.find((t) => t.weekNumber === Number(week.weekNumber))
    if (!target) continue

    // What stays on the calendar can't be changed by another answer.
    if (!week.workouts?.some((workout) => countsForWeek(workout, target))) continue

    for (const workout of week.workouts) {
      if (!countsForWeek(workout, target)) continue
      const minutes = workout.durationMinutes || 0
      if (minutes < MIN_WORKOUT_MINUTES || minutes > MAX_WORKOUT_MINUTES) {
        violations.push({
          weekNumber: week.weekNumber,
          kind: 'invalid_duration',
          message: `Week ${week.weekNumber}: "${workout.title || workout.type}" has an implausible duration of ${minutes} minutes (must be ${MIN_WORKOUT_MINUTES}-${MAX_WORKOUT_MINUTES} for a non-Rest session).`
        })
      } else if (minutes > maxMinutesOf(workout, target)) {
        violations.push({
          weekNumber: week.weekNumber,
          kind: 'long_run',
          message: `Week ${week.weekNumber}: the run "${workout.title || workout.type}" lasts ${minutes} minutes, but no run may last longer than ${target.maxRunMinutes} minutes in this week, because of how far the athlete has run lately. Shorten it, and use other sessions for the rest of the volume.`
        })
      }
    }

    // Nothing is left that could give way to what the athlete asked for.
    if (week.workouts.every((w) => !countsForWeek(w, target) || isRequested(w, target))) continue

    const scheduledTss = weekScheduledTss(week, target)
    const maxLoad = tssLimit(target)
    if (maxLoad && scheduledTss > maxLoad) {
      const goal = target.tssTarget
        ? `the target is ${target.tssTarget} TSS. Lower the intensity or duration to come close to the target.`
        : `the limit is ${target.maxTss} TSS. Lower the intensity or duration to stay below it.`
      violations.push({
        weekNumber: week.weekNumber,
        kind: 'over_tss',
        message: `Week ${week.weekNumber}: the workouts add up to ${Math.round(scheduledTss)} TSS but ${goal}`
      })
    }

    const budget = minutesBudget(target)
    if (!budget) continue

    const scheduled = weekScheduledMinutes(week, target)
    if (scheduled > budget.limit) {
      const goal = target.volumeTargetMinutes
        ? `the volume target is ${target.volumeTargetMinutes} minutes. Reduce total scheduled time to within ±10% of the target — do not fill every availability slot.`
        : `the limit is ${target.maxMinutes} minutes, because of how much the athlete has trained lately. Reduce the total scheduled time to stay below it.`
      violations.push({
        weekNumber: week.weekNumber,
        kind: 'over_volume',
        message: `Week ${week.weekNumber}${target.isRecovery ? ' (RECOVERY week)' : ''}: scheduled ${scheduled} minutes${takenMinutes(target) ? ` (${takenMinutes(target)} of them locked or already done)` : ''} but ${goal}`
      })
    }
  }

  return violations
}

/**
 * Whether weeks that were shortened still hold too much load, as with a single session whose TSS has
 * to be a mistake. Their minutes can only exceed a target below the shortest session.
 */
export function staysOverLoaded(weeks: GeneratedBlockWeek[], targets: WeekVolumeTarget[]): boolean {
  return validateGeneratedBlockWeeks(weeks, targets).some(({ kind }) => kind === 'over_tss')
}

/**
 * Gives every requested week its one entry of the answer, under its number within the block. The
 * model numbers the weeks within the block or within the whole plan. `missing` are the weeks without
 * a clear entry or without sessions; a week with no day left to plan may be left out.
 */
export function resolveGeneratedWeeks(
  weeks: GeneratedBlockWeek[],
  targets: WeekVolumeTarget[],
  globalWeekStart: number
): { weeks: GeneratedBlockWeek[]; missing: number[] } {
  const usable = weeks.filter((week) => Array.isArray(week?.workouts))
  const resolve = (offset: number) => {
    const missing: number[] = []
    const resolved = targets.flatMap(({ weekNumber, allowedDaysOfWeek }) => {
      const entries = usable.filter((week) => Number(week.weekNumber) === weekNumber + offset)
      if (entries.length === 1) return [{ ...entries[0]!, weekNumber }]
      if (entries.length > 1 || allowedDaysOfWeek?.length !== 0) missing.push(weekNumber)
      return []
    })
    return { weeks: resolved, missing }
  }

  const withSessions = (result: ReturnType<typeof resolve>) => {
    const empty = result.weeks.filter((week) =>
      lacksSessions(
        week,
        targets.find((target) => target.weekNumber === week.weekNumber)!
      )
    )
    return { ...result, missing: [...result.missing, ...empty.map((week) => week.weekNumber)] }
  }

  const withinBlock = resolve(0)
  const lastWeek = Math.max(...targets.map((target) => target.weekNumber))
  const numbers = usable.map((week) => Number(week.weekNumber))
  // A number before the block's start in the plan can only count within the block.
  const exceedsBlock =
    numbers.some((number) => number > lastWeek) &&
    !numbers.some((number) => number < globalWeekStart)
  if (globalWeekStart === 1 || (withinBlock.missing.length === 0 && !exceedsBlock)) {
    return withSessions(withinBlock)
  }
  const withinPlan = resolve(globalWeekStart - 1)
  return withSessions(withinPlan.missing.length === 0 ? withinPlan : withinBlock)
}

/** Feedback for an answer in which `resolveGeneratedWeeks` found weeks missing. */
export function formatMissingWeeksFeedback(missing: number[], weekCount: number): string {
  return [
    `YOUR PREVIOUS RESPONSE WAS REJECTED: week ${missing.join(', ')} was missing, appeared more than once or had no training session on its available days.`,
    '',
    `Regenerate the FULL response with exactly one entry for each week from 1 to ${weekCount}, numbered within this block, and with training sessions in every week that has a volume target. Week ${missing.join(', ')} needs at least one session, which can be short and very easy.`
  ].join('\n')
}

export function formatViolationsFeedback(violations: BlockVolumeViolation[]): string {
  const budgetRule = violations.some(
    ({ kind, message }) => kind === 'over_volume' && /target/.test(message)
  )
    ? " The weekly volume targets are hard budgets: the sum of workout durations in each week MUST stay within ±10% of that week's target. Availability slots are windows when the athlete CAN train — schedule only as many sessions as the volume budget allows, never one per slot per day."
    : ''
  return [
    'YOUR PREVIOUS RESPONSE WAS REJECTED FOR THE FOLLOWING VIOLATIONS:',
    ...violations.map((v) => `- ${v.message}`),
    '',
    `Regenerate the FULL response fixing every violation.${budgetRule}`
  ].join('\n')
}

/** The session with another duration, and nothing in it that still describes the old one. */
function withDuration(workout: GeneratedBlockWorkout, minutes: number): GeneratedBlockWorkout {
  const before = workout.durationMinutes || 0
  if (minutes === before) return workout
  const changed: GeneratedBlockWorkout = { ...workout, durationMinutes: minutes }
  if (workout.title) changed.title = titleWithoutAmounts(workout.title, workout.type)
  if (workout.description) changed.description = withoutAmounts(workout.description)
  if (workout.reasoningText) changed.reasoningText = withoutAmounts(workout.reasoningText)
  // A duration that was too short to be true says nothing about the pace or the load.
  const factor = minutes < before ? minutes / before : null
  if (workout.distanceMeters) {
    changed.distanceMeters =
      (factor && Math.round((workout.distanceMeters * factor) / 100) * 100) || null
  }
  if (typeof workout.tssEstimate === 'number') {
    const load = workout.tssEstimate * (factor ?? 1)
    // The generators raise a load that is too low for the session. That has to happen before the
    // week is compared with its limits. Rounding down alone must not make it too low.
    const agreeing = agreeingTss({ ...changed, tss: Math.round(load) })
    if (agreeing <= Math.round(load)) changed.tssEstimate = Math.round(load)
    else changed.tssEstimate = factor ? Math.ceil(load) : agreeing
  }
  return changed
}

/**
 * Shortens the sessions until the week, with what is locked in it, comes to `aim`. The lightest are
 * left out until the rest stays within `limit`. The last one goes only when there are locked ones.
 */
function fitWeek(
  sessions: GeneratedBlockWorkout[],
  target: WeekVolumeTarget,
  options: {
    totalOf: typeof weekScheduledMinutes
    locked: number
    aim: number
    limit: number
    round: (value: number) => number
  }
): GeneratedBlockWorkout[] {
  const { aim, limit, round } = options
  const totalOf = (workouts: GeneratedBlockWorkout[]) =>
    options.totalOf({ weekNumber: target.weekNumber, workouts }, target)
  const requested = sessions.filter((w) => isRequested(w, target))
  const locked = requested.length ? totalOf(requested) : options.locked

  let kept = sessions
  for (;;) {
    const counted = kept.filter((w) => countsForWeek(w, target) && !requested.includes(w))
    if (counted.length === 0) return kept
    if (locked >= limit) return kept.filter((w) => !counted.includes(w))

    const factor = Math.min(1, Math.max(0, aim - locked) / (totalOf(kept) - locked))
    const scaled = kept.map((w) => {
      if (factor === 1 || !counted.includes(w)) return w
      const minutes = w.durationMinutes || 0
      const shorter = Math.max(MIN_WORKOUT_MINUTES, round((minutes * factor) / 5) * 5)
      return withDuration(w, Math.min(minutes, shorter))
    })
    if (totalOf(scaled) <= limit || (counted.length === 1 && !locked)) return scaled

    const lightest = counted.reduce((a, b) => (scheduledLoad(b) <= scheduledLoad(a) ? b : a))
    kept = kept.filter((w) => w !== lightest)
  }
}

/**
 * Deterministic fallback when the AI ignores corrective feedback: clamp
 * implausible durations and proportionally scale down over-volume weeks
 * (durations and TSS together) to target * CLAMP_RATIO. Sessions have a minimum
 * duration, so a small budget also gets fewer of them: the lightest go first.
 * Mutates nothing; returns new week objects plus a log of adjustments.
 */
export function clampGeneratedBlockWeeks(
  weeks: GeneratedBlockWeek[],
  targets: WeekVolumeTarget[]
): { weeks: GeneratedBlockWeek[]; adjustments: string[] } {
  const adjustments: string[] = []

  const clamped = weeks.map((week) => {
    const target = targets.find((t) => t.weekNumber === Number(week.weekNumber))
    if (!target) return week

    let workouts = (week.workouts || []).map((w) => {
      if (!countsForWeek(w, target)) return w
      const minutes = w.durationMinutes || 0
      const longest = maxMinutesOf(w, target)
      if (minutes < MIN_WORKOUT_MINUTES || minutes > longest) {
        const fixed = Math.min(Math.max(minutes, MIN_WORKOUT_MINUTES), longest)
        adjustments.push(
          `Week ${week.weekNumber}: "${w.title || w.type}" duration ${minutes}min -> ${fixed}min`
        )
        return withDuration(w, fixed)
      }
      return w
    })

    const budget = minutesBudget(target)
    if (budget) {
      const scheduled = weekScheduledMinutes({ ...week, workouts }, target)

      if (scheduled > budget.limit) {
        workouts = fitWeek(workouts, target, {
          totalOf: weekScheduledMinutes,
          locked: takenMinutes(target),
          ...budget,
          // Nothing may exceed a limit, so that rounding up would cost a session.
          round: budget.aim === budget.limit ? Math.floor : Math.round
        })
        adjustments.push(
          `Week ${week.weekNumber}: scaled ${scheduled}min down to ~${Math.round(budget.aim)}min (target ${target.volumeTargetMinutes || 'none'}min)`
        )
      }
    }

    const scheduledTss = weekScheduledTss({ ...week, workouts }, target)
    const limit = tssLimit(target)
    if (limit && scheduledTss > limit) {
      workouts = fitWeek(workouts, target, {
        totalOf: weekScheduledTss,
        locked: takenTss(target),
        aim: limit,
        limit,
        round: Math.floor
      })
      adjustments.push(
        `Week ${week.weekNumber}: scaled ${Math.round(scheduledTss)} TSS down to ~${Math.round(limit)} TSS (target ${target.tssTarget || 'none'} TSS)`
      )
    }

    return { ...week, workouts }
  })

  return { weeks: clamped, adjustments }
}
