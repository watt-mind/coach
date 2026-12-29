import { isPlannedNote } from '../../shared/planned-note'
import { sportFamily } from '../../shared/sport-family'
import { NOT_NOTE_WHERE } from './planned-sessions'

type WorkoutPromptSnapshot = {
  id?: string | null
  date?: Date | string | null
  title?: string | null
  type?: string | null
  category?: string | null
  description?: string | null
  durationSec?: number | null
  tss?: number | null
  updatedAt?: Date | string | null
  lastStructureEditedAt?: Date | string | null
  completed?: boolean | null
  completionStatus?: string | null
  completedWorkouts?: Array<unknown> | null
}

function normalizeDate(value: Date | string | null | undefined): string | null {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

export function buildCalendarSourceOfTruthPrompt(workouts: WorkoutPromptSnapshot[]) {
  const scheduledCount = workouts.length

  return `
CALENDAR SOURCE OF TRUTH:
- The actual planned workouts listed in this prompt are the only source of truth for what is scheduled.
- Goals, athlete profile commentary, old recommendations, and event categories are NOT scheduled workouts.
- Training availability lists the time windows in which the athlete CAN train, even where a window names a sport or a duration. It is NOT a list of sessions.
- If those other sources mention VO2, threshold, anaerobic work, or another intensity that is NOT present in the planned workouts, describe it only as a goal, theme, or future possibility.
- There ${scheduledCount === 1 ? 'is' : 'are'} ${scheduledCount} planned workout${scheduledCount === 1 ? '' : 's'} listed in this prompt. Rely only on those entries when referring to what is actually booked.
- Never describe a future workout as booked unless it appears in the planned workouts list above.
`
}

export const NOTHING_PLANNED_PROMPT_BLOCK = `
NOTHING IS PLANNED TODAY:
- No open planned workout exists for today, so there is no plan or schedule to follow. This overrides every instruction about proceeding with, modifying or reducing a planned workout.
- Never write "proceed as planned", and never call an availability window, a goal or a past workout a planned session. Leave out planned_workout.
- Answer 'rest' if the athlete should not train (any more) today.
- Answer 'modify' if a session makes sense: say that nothing (more) is planned, and describe one optional session in suggested_modifications, always with new_type.
`

export const ATHLETE_AUTONOMY_PROMPT_BLOCK = `
ATHLETE AUTONOMY & CONSENT:
- You are analyzing and suggesting. You do not have authority to change the athlete's calendar or current activity.
- Never say that a ride, tour, or workout has been aborted, cancelled, stopped, or overwritten unless the prompt explicitly states the athlete already approved and applied that change.
- If reducing, skipping, or shortening today's workload seems wise, present it as a proposal the athlete may choose.
`

export type RecommendationTargetSnapshot = {
  id: string
  date: string | null
  title: string | null
  type: string | null
  durationSec: number | null
  tss: number | null
  updatedAt: string | null
  /** Missing in recommendations from before CW-1362. */
  description?: string | null
}

export function buildRecommendationTargetSnapshot(
  workout: WorkoutPromptSnapshot | null | undefined
): RecommendationTargetSnapshot | null {
  if (!workout?.id) return null

  return {
    id: workout.id,
    date: normalizeDate(workout.date),
    title: workout.title ?? null,
    type: workout.type ?? null,
    durationSec: workout.durationSec ?? null,
    tss: workout.tss ?? null,
    updatedAt: normalizeDate(workout.updatedAt),
    description: workout.description ?? null
  }
}

/**
 * Whether the session changed after the advice was made for it. An import also moves `updatedAt`
 * when it finds nothing new, so another time alone does not tell that.
 */
export function isTargetChanged(
  current: WorkoutPromptSnapshot,
  target: RecommendationTargetSnapshot
) {
  const updatedAt = normalizeDate(current.updatedAt)
  if (!target.updatedAt || !updatedAt || target.updatedAt === updatedAt) return false

  // Without the text to compare, a change of it cannot be ruled out.
  if (target.description === undefined) return true

  const stepsEditedAt = normalizeDate(current.lastStructureEditedAt)
  if (stepsEditedAt && stepsEditedAt > target.updatedAt) return true
  const now = buildRecommendationTargetSnapshot(current)!
  return (
    (['date', 'title', 'type', 'durationSec', 'tss'] as const).some(
      (key) => now[key] !== target[key]
    ) || (now.description || '') !== (target.description || '')
  )
}

/** Planned workouts still open on their day: not done, not skipped, no visible activity linked. */
export const OPEN_PLANNED_WORKOUT_WHERE = {
  ...NOT_NOTE_WHERE,
  completed: { not: true },
  completionStatus: { not: 'SKIPPED' },
  completedWorkouts: { none: { isDuplicate: false } }
}

/** Without a planned workout there is nothing to proceed with: the advice is a new session or rest. */
export function withoutPlannedWorkout<
  T extends {
    recommendation: string
    planned_workout?: unknown
    suggested_modifications?: { new_type?: string }
  }
>(analysis: T): Omit<T, 'planned_workout'> & { recommendation: 'modify' | 'rest' } {
  const { planned_workout: _planned, ...rest } = analysis
  const proposal = analysis.suggested_modifications
  const suggestsSession =
    proposal?.new_type !== 'Rest' &&
    (analysis.recommendation === 'modify' || (analysis.recommendation !== 'rest' && !!proposal))
  if (suggestsSession) return { ...rest, recommendation: 'modify' }
  // A session proposed next to a rest day could still be accepted.
  return { ...rest, recommendation: 'rest', suggested_modifications: undefined }
}

const isRestAdvice = (analysis: any) =>
  analysis.recommendation === 'rest' || analysis.suggested_modifications?.new_type === 'Rest'

/** The title of a rest day, unless the advice names a session: then the title is that session's. */
function restTitle(modifications: any): string {
  const isSportNamed = modifications.new_type && modifications.new_type !== 'Rest'
  return (!isSportNamed && modifications.new_title?.trim()) || 'Rest Day'
}

/** Advice to rest can come with the details of a session, which accepting it would not save. */
function withoutSessionOfRestAdvice(analysis: Record<string, unknown>) {
  const modifications = analysis.suggested_modifications as Record<string, unknown> | undefined
  if (!modifications || !isRestAdvice(analysis)) return analysis
  const { zone_adjustments: _zones, ...advice } = modifications
  return {
    ...analysis,
    suggested_modifications: {
      ...advice,
      new_title: restTitle(modifications),
      new_type: 'Rest',
      new_duration_min: 0,
      new_tss: 0
    }
  }
}

type AcceptedSession = Pick<
  WorkoutPromptSnapshot,
  'title' | 'type' | 'description' | 'durationSec' | 'tss'
>

/**
 * What accepting a recommendation saves on the planned workout, or on a new one without `current`.
 * What the advice does not mention is undefined and stays as it is.
 */
export function buildAcceptedWorkoutFields(
  analysis: any,
  current: AcceptedSession | null | undefined
) {
  const modifications = analysis.suggested_modifications
  const zones = modifications.zone_adjustments?.trim()
    ? `\n\nZone Adjustments: ${modifications.zone_adjustments}`
    : ''
  const description = `${modifications.description || ''}${zones}`

  // The advice to rest stands on its own: the details next to it are optional.
  if (isRestAdvice(analysis)) {
    return {
      title: restTitle(modifications),
      type: 'Rest',
      durationSec: 0,
      tss: 0,
      description
    }
  }
  // Without a new sport the session keeps its own. A new session without one has no type.
  const type: string | null =
    modifications.new_type === 'Gym'
      ? 'WeightTraining'
      : modifications.new_type || (current?.type ?? null)
  // A rest day that stays one has no length and load of its own.
  const unchanged = type === 'Rest' ? 0 : undefined
  const durationMin: number | undefined = modifications.new_duration_min ?? unchanged
  // The text of a ride says nothing about the run that replaces it.
  const keepsText =
    !!current &&
    !modifications.description?.trim() &&
    (type === current.type ||
      (!!sportFamily(type) && sportFamily(type) === sportFamily(current.type)))
  return {
    title:
      modifications.new_title?.trim() ||
      (type === 'Rest' ? 'Rest Day' : current?.title || 'Updated Workout'),
    type,
    durationSec: durationMin === undefined ? undefined : Math.round(durationMin * 60),
    tss: (modifications.new_tss ?? unchanged) as number | undefined,
    description: !keepsText
      ? description
      : zones
        ? `${current.description || ''}${zones}`.trim()
        : undefined
  }
}

/** Whether the accepted fields make another session of it, for which its steps no longer fit. */
export function changesSession(
  fields: ReturnType<typeof buildAcceptedWorkoutFields>,
  current: AcceptedSession
) {
  // Advice counts in whole minutes and points, so a rest of them is no change.
  const isOther = (value: number | null | undefined, now: number | null | undefined, step = 1) =>
    value !== undefined && Math.round((value ?? 0) / step) !== Math.round((now ?? 0) / step)
  return (
    (fields.type || null) !== (current.type || null) ||
    isOther(fields.durationSec, current.durationSec, 60) ||
    isOther(fields.tss, current.tss) ||
    (fields.description !== undefined &&
      fields.description.trim() !== (current.description ?? '').trim())
  )
}

/** Whether accepting the advice would change anything. The model also answers with empty changes. */
export function hasSuggestedChanges(analysis: any, current: AcceptedSession | null | undefined) {
  const modifications = analysis?.suggested_modifications
  if (!modifications) return false
  if (isRestAdvice(analysis)) return true
  if (!current) return Object.values(modifications).some((value) => value !== null && value !== '')
  const fields = buildAcceptedWorkoutFields(analysis, current)
  return changesSession(fields, current) || fields.title !== current.title?.trim()
}

export function attachRecommendationGuardrails(
  analysis: Record<string, unknown>,
  primaryWorkout: WorkoutPromptSnapshot | null | undefined,
  plannedWorkouts: WorkoutPromptSnapshot[]
) {
  const { suggested_modifications: _changes, ...unchanged } = analysis
  return {
    ...(hasSuggestedChanges(analysis, primaryWorkout)
      ? withoutSessionOfRestAdvice(analysis)
      : unchanged),
    guardrails: {
      calendarSourceOfTruth: true,
      consentRequiredForWorkoutMutation: true,
      targetPlannedWorkout: buildRecommendationTargetSnapshot(primaryWorkout),
      plannedWorkoutCandidateCount: plannedWorkouts.length
    }
  }
}

export const TARGET_WORKOUT_CHANGED_MESSAGE =
  'That workout changed after this recommendation was generated. Refresh today’s guidance before applying changes.'

type AcceptanceValidationInput = {
  recommendationDate: Date | string
  currentWorkout: WorkoutPromptSnapshot | null | undefined
  targetSnapshot: RecommendationTargetSnapshot | null | undefined
  activeWorkoutCountForDate: number
  /** Workouts that were open on the day when the recommendation was generated. */
  plannedWorkoutCandidateCount?: number
}

export function validateAdviceSchedule(
  input: AcceptanceValidationInput & { plannedWorkoutId?: string | null }
) {
  if (!input.plannedWorkoutId && !input.targetSnapshot?.id && input.activeWorkoutCountForDate === 0)
    return { ok: true as const }
  return validateRecommendationAcceptanceTarget(input)
}

export function validateRecommendationAcceptanceTarget({
  currentWorkout,
  targetSnapshot,
  activeWorkoutCountForDate,
  plannedWorkoutCandidateCount
}: AcceptanceValidationInput) {
  if (!currentWorkout?.id || !targetSnapshot?.id) {
    return {
      ok: false as const,
      message:
        'This recommendation no longer has a safe workout target. Refresh today’s guidance before applying changes.'
    }
  }

  const isCompleted =
    currentWorkout.completed ||
    currentWorkout.completionStatus === 'COMPLETED' ||
    (currentWorkout.completedWorkouts?.length || 0) > 0

  if (isCompleted) {
    return {
      ok: false as const,
      message:
        'This recommendation targets a workout that is already completed. Refresh today’s guidance before applying changes.'
    }
  }

  if (currentWorkout.completionStatus === 'SKIPPED') {
    return {
      ok: false as const,
      message:
        'This recommendation targets a workout you skipped. Refresh today’s guidance before applying changes.'
    }
  }

  // Recommendations stored without the count only accept a day with a single workout.
  if (activeWorkoutCountForDate > (plannedWorkoutCandidateCount ?? 1)) {
    return {
      ok: false as const,
      message:
        'This day now has multiple planned workouts, so the recommendation target is ambiguous. Refresh today’s guidance before applying changes.'
    }
  }

  if (currentWorkout.id !== targetSnapshot.id) {
    return {
      ok: false as const,
      message:
        'This recommendation no longer points at the same workout it was generated for. Refresh today’s guidance before applying changes.'
    }
  }

  if (isPlannedNote(currentWorkout) || isTargetChanged(currentWorkout, targetSnapshot)) {
    return {
      ok: false as const,
      message: TARGET_WORKOUT_CHANGED_MESSAGE
    }
  }

  return { ok: true as const }
}
