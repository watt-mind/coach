import { GEMINI_REQUEST_TIMEOUT_MS, generateStructuredAnalysis } from '../gemini'
import { getCurrentTaskExecution } from '../task-registry'
import type { WorkoutAnalysisFactsV2 } from '../workout-analysis-facts'
import {
  analysisSchema,
  clampAnalysisScore,
  type StructuredAnalysis
} from './workout-analysis-prompt'

/** With at least this share of the planned intervals hit, execution was not poor... */
const HIGH_HIT_RATE = 90
const HIGH_HIT_RATE_MIN_SCORE = 5
/** ...and with at most this share it was not strong ("7-8: strong, solid execution"). */
const LOW_HIT_RATE = 50
const LOW_HIT_RATE_MAX_SCORE = 7
/** A second answer is not worth asking for with less time than this left. */
const MIN_RETRY_MS = 45_000

/**
 * The nearest execution score that fits the measured interval hit rate, or null when the
 * score does not contradict it or the facts cannot be relied on (CW-1183).
 */
export function getContradictedExecutionScore(
  analysis: StructuredAnalysis | null | undefined,
  facts: WorkoutAnalysisFactsV2 | null | undefined
): number | null {
  const score = clampAnalysisScore(analysis?.scores?.execution)
  const adherence = facts?.adherence
  if (score === null || !adherence?.adherenceAssessable) return null
  const hitRate = adherence.workIntervalHitRate
  if (hitRate === null || !adherence.workIntervalHitRateReliable) return null

  if (hitRate >= HIGH_HIT_RATE && score < HIGH_HIT_RATE_MIN_SCORE) {
    // Every interval can be hit in a session that was still cut short
    return adherence.executionClassification === 'shortened' ? null : HIGH_HIT_RATE_MIN_SCORE
  }
  if (hitRate <= LOW_HIT_RATE && score > LOW_HIT_RATE_MAX_SCORE) {
    // Without the planned structure in a full-length recording the laps may simply not
    // match the plan, which says nothing about how well the athlete did
    const isMeasuredMiss = adherence.structureMatched || (adherence.durationVsPlanPct ?? 100) < 85
    return isMeasuredMiss ? LOW_HIT_RATE_MAX_SCORE : null
  }
  return null
}

function buildRetryPrompt(prompt: string, score: number, hitRate: number): string {
  return `${prompt}

CORRECTION: A first version of this analysis gave an Execution score of ${score}/10. That contradicts the measured facts: the athlete hit ${hitRate}% of the planned work intervals. Write the complete analysis again. The Execution score, its explanation, the Overall score and all text must agree with that hit rate and with each other. Do not mention this correction or the first version.`
}

/** Replace a score that a text states as "2/10" or "2 out of 10", but not "2/10 intervals". */
function replaceStatedScore(text: string, from: number, to: number): string {
  const stated = new RegExp(
    `(?<![\\d.,/])${from}(?:[.,]0)?(\\s*/\\s*|\\s+out of\\s+)10(?![\\d%]|[.,]\\d|\\s+\\p{L})`,
    'giu'
  )
  return text.replace(stated, (_match, separator: string) => `${to}${separator}10`)
}

/**
 * Generate the analysis of a workout. An execution score that contradicts the measured
 * interval hit rate is sent back once, so that the model corrects text and score together.
 * If that does not help, the score is moved to the nearest one that fits.
 *
 * The second request is part of the same analysis: it does not count towards the athlete's
 * quota and shares the time limit of the first one.
 */
export async function generateWorkoutAnalysis(params: {
  prompt: string
  model: Parameters<typeof generateStructuredAnalysis>[2]
  userId: string
  workoutId: string
  facts: WorkoutAnalysisFactsV2 | null | undefined
  /** Started by a sync, not by the athlete: it has an allowance of its own. */
  isAutomatic?: boolean
}): Promise<StructuredAnalysis> {
  const { prompt, model, userId, workoutId, facts, isAutomatic } = params
  const tracking = {
    userId,
    operation: 'workout_analysis',
    ...(isAutomatic && { usageOperation: 'automatic_workout_analysis' }),
    entityType: 'Workout',
    entityId: workoutId
  }

  const startedAt = Date.now()
  let analysis = await generateStructuredAnalysis<StructuredAnalysis>(
    prompt,
    analysisSchema,
    model,
    tracking
  )
  if (getContradictedExecutionScore(analysis, facts) === null) return analysis

  const timeoutMs = GEMINI_REQUEST_TIMEOUT_MS - (Date.now() - startedAt)
  if (timeoutMs >= MIN_RETRY_MS) {
    try {
      const second = await generateStructuredAnalysis<StructuredAnalysis>(
        buildRetryPrompt(
          prompt,
          clampAnalysisScore(analysis.scores!.execution)!,
          facts!.adherence.workIntervalHitRate!
        ),
        analysisSchema,
        model,
        { ...tracking, counted: false, maxRetries: 0, timeoutMs }
      )
      if (clampAnalysisScore(second?.scores?.execution) !== null) analysis = second
    } catch {
      // The first analysis is still good enough to correct, unless the run was stopped.
      // `generateStructuredAnalysis` has already logged the failure.
      getCurrentTaskExecution()?.signal?.throwIfAborted()
    }
  }

  const corrected = getContradictedExecutionScore(analysis, facts)
  if (corrected === null) return analysis
  const scores = analysis.scores!
  const explanation = scores.execution_explanation
  return {
    ...analysis,
    scores: {
      ...scores,
      execution: corrected,
      execution_explanation: explanation
        ? replaceStatedScore(explanation, clampAnalysisScore(scores.execution)!, corrected)
        : explanation
    }
  }
}
