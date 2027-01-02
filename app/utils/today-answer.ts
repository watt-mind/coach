import { isUnplannedSessionAdvice } from './recommendation'

/** What the Today card opens with; null means that the workout itself is the headline. */
export type TodayLead = 'done' | 'decision' | 'no_workout' | null

/** The athlete decided not to do it; a recording linked later still counts. */
export function isSkippedWorkout(workout: any): boolean {
  return workout.completionStatus === 'SKIPPED' && !workout.completed
}

/** Training without a plan overtakes the advice that was given before it. */
function isNewerThanUnplannedTraining(recommendation: any, done: any[]): boolean {
  const ends = done.flatMap(({ unplannedUntil }) => unplannedUntil ?? [])
  if (!ends.length || ends.length < done.length) return true
  return ends.every((end) => Date.parse(recommendation.createdAt) > Date.parse(end))
}

/** Sorts out what the athlete has to know first from today's workouts and the coach's advice. */
export function todayAnswer(
  workouts: any[],
  recommendation: any,
  /** False when today's workouts could not be loaded. */
  { workoutsKnown = true } = {}
) {
  const planned = workouts.filter((workout) => !isSkippedWorkout(workout))
  // A rest entry is no training: it is neither open nor done.
  const training = planned.filter(({ type }) => type !== 'Rest')
  const open = training.filter(({ completed }) => !completed)
  const allDone = training.length > 0 && !open.length

  const hasDecision =
    recommendation?.status === 'COMPLETED' &&
    !!recommendation.recommendation &&
    !isUnplannedSessionAdvice(recommendation)

  // Advice about a session holds only while that session is still to be done today. An accepted
  // change to rest leaves it as a rest entry. Whoever follows advice to rest by skipping or moving
  // the session still has to rest.
  const targetId =
    recommendation?.analysisJson?.guardrails?.targetPlannedWorkout?.id ??
    recommendation?.plannedWorkoutId
  const openTarget = planned.find(({ id, completed }) => id === targetId && !completed)
  const isFollowedRest =
    hasDecision &&
    recommendation.recommendation === 'rest' &&
    !workouts.some(({ id, completed }) => id === targetId && completed)

  // After training only advice that was made without an open workout still applies.
  const adviceApplies =
    !!recommendation &&
    (targetId && workoutsKnown
      ? (!!openTarget || isFollowedRest) && !allDone
      : !allDone ||
        (recommendation.status === 'COMPLETED' &&
          recommendation.analysisJson?.guardrails?.plannedWorkoutCandidateCount === 0 &&
          !recommendation.userAccepted)) &&
    isNewerThanUnplannedTraining(recommendation, allDone ? training : [])

  let lead: TodayLead = null
  if (allDone) lead = 'done'
  else if (hasDecision && adviceApplies) lead = 'decision'
  else if (!training.length && adviceApplies && isUnplannedSessionAdvice(recommendation))
    lead = 'no_workout'

  return {
    lead,
    allDone,
    adviceApplies,
    /** Whether the session that the advice changes is still there to be changed. */
    canChangeSession: adviceApplies && (!targetId || !workoutsKnown || !!openTarget),
    /** Whether training is ahead and the coach has not advised against it or changed it. */
    clearToTrain:
      open.length > 0 &&
      (!hasDecision || !adviceApplies || recommendation.recommendation === 'proceed'),
    open,
    /**
     * The next open workout leads; what is done moves below it. Advice against a session stands
     * above that session, which can be a later one.
     */
    main:
      (lead === 'decision' && recommendation.recommendation !== 'proceed' && openTarget) ||
      (open[0] ?? training[0] ?? planned[0] ?? null)
  }
}
