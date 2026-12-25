import { isUnplannedSessionAdvice } from './recommendation'

/** What the Today card opens with; null means that the workout itself is the headline. */
export type TodayLead = 'done' | 'decision' | 'no_workout' | null

/** The athlete decided not to do it; a recording linked later still counts. */
export function isSkippedWorkout(workout: any): boolean {
  return workout.completionStatus === 'SKIPPED' && !workout.completed
}

/** Sorts out what the athlete has to know first from today's workouts and the coach's advice. */
export function todayAnswer(workouts: any[], recommendation: any) {
  const planned = workouts.filter((workout) => !isSkippedWorkout(workout))
  // A rest entry is no training: it is neither open nor done.
  const training = planned.filter(({ type }) => type !== 'Rest')
  const open = training.filter(({ completed }) => !completed)
  const allDone = training.length > 0 && !open.length

  const hasDecision =
    recommendation?.status === 'COMPLETED' &&
    !!recommendation.recommendation &&
    !isUnplannedSessionAdvice(recommendation)

  // After training only advice that was made without an open workout still applies.
  const adviceApplies =
    !!recommendation &&
    (!allDone ||
      (recommendation.status === 'COMPLETED' &&
        recommendation.analysisJson?.guardrails?.plannedWorkoutCandidateCount === 0 &&
        !recommendation.userAccepted))

  let lead: TodayLead = null
  if (allDone) lead = 'done'
  else if (hasDecision) lead = 'decision'
  else if (!training.length && isUnplannedSessionAdvice(recommendation)) lead = 'no_workout'

  return {
    lead,
    allDone,
    adviceApplies,
    /** Whether training is ahead and the coach has not advised against it or changed it. */
    clearToTrain: open.length > 0 && (!hasDecision || recommendation.recommendation === 'proceed'),
    open,
    /** The next open workout leads; what is done moves below it. */
    main: open[0] ?? training[0] ?? planned[0] ?? null
  }
}
