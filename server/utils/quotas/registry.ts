import type { SubscriptionTier } from '@prisma/client'

export type QuotaOperation =
  | 'chat'
  | 'workout_analysis'
  | 'athlete_profile_generation'
  | 'goal_suggestions'
  | 'goal_review'
  | 'weekly_plan_generation'
  | 'nutrition_analysis'
  | 'daily_checkin'
  | 'custom_report_generation'
  | 'unified_report_generation'
  | 'activity_recommendation'
  | 'meal_recommendation'
  | 'generate_structured_workout'
  | 'wellness_analysis'
  | 'chat_transcription'
  | 'chat_tts'
  | 'generate_recommendations'
  | 'nutrition_log'
  | 'score_explanations'
  | 'trend_explanation'
  | 'nutrition_photo_estimate'
  | 'plan_structure'
  | 'generate_implementation_guide'
  | 'generate_workout_messages'
  | 'automatic_workout_analysis'
  | 'analyze_plan_adherence'

export type EnforcementType = 'STRICT' | 'MEASURE'
export type ResetType = 'ROLLING' | 'CALENDAR'

export interface QuotaDefinition {
  limit: number
  window: string // postgres interval string: '4 hours', '7 days', etc.
  enforcement: EnforcementType
  resetType?: ResetType
}

/**
 * The MEASURE entries are only measured: their limits were set without figures on real use.
 * Compare them with it before making them STRICT.
 */
export const QUOTA_REGISTRY: Record<
  SubscriptionTier,
  Partial<Record<QuotaOperation, QuotaDefinition>>
> = {
  FREE: {
    chat: { limit: 5, window: '4 hours', enforcement: 'STRICT' },
    workout_analysis: { limit: 6, window: '7 days', enforcement: 'STRICT' },
    athlete_profile_generation: { limit: 1, window: '24 hours', enforcement: 'STRICT' },
    goal_suggestions: { limit: 1, window: '24 hours', enforcement: 'STRICT' },
    goal_review: { limit: 1, window: '24 hours', enforcement: 'STRICT' },
    daily_checkin: { limit: 1, window: '1 day', enforcement: 'STRICT', resetType: 'CALENDAR' },
    unified_report_generation: { limit: 1, window: '30 days', enforcement: 'STRICT' },
    nutrition_analysis: { limit: 3, window: '7 days', enforcement: 'STRICT' },
    activity_recommendation: {
      limit: 2,
      window: '1 day',
      enforcement: 'STRICT',
      resetType: 'CALENDAR'
    },
    meal_recommendation: { limit: 3, window: '24 hours', enforcement: 'STRICT' },
    generate_structured_workout: { limit: 5, window: '7 days', enforcement: 'STRICT' },
    wellness_analysis: { limit: 3, window: '7 days', enforcement: 'STRICT' },
    custom_report_generation: { limit: 1, window: '30 days', enforcement: 'STRICT' },
    weekly_plan_generation: { limit: 1, window: '7 days', enforcement: 'STRICT' },
    chat_transcription: { limit: 10, window: '4 hours', enforcement: 'MEASURE' },
    chat_tts: { limit: 10, window: '4 hours', enforcement: 'MEASURE' },
    generate_recommendations: { limit: 2, window: '7 days', enforcement: 'MEASURE' },
    nutrition_log: { limit: 20, window: '24 hours', enforcement: 'MEASURE' },
    score_explanations: { limit: 3, window: '24 hours', enforcement: 'MEASURE' },
    trend_explanation: { limit: 10, window: '24 hours', enforcement: 'MEASURE' },
    nutrition_photo_estimate: { limit: 20, window: '24 hours', enforcement: 'MEASURE' },
    plan_structure: { limit: 10, window: '24 hours', enforcement: 'MEASURE' },
    generate_implementation_guide: { limit: 10, window: '24 hours', enforcement: 'MEASURE' },
    generate_workout_messages: { limit: 10, window: '24 hours', enforcement: 'MEASURE' },
    // Started by a sync, so it leaves the allowance for analyses started by hand alone.
    automatic_workout_analysis: { limit: 6, window: '7 days', enforcement: 'STRICT' },
    // The comparison of a workout with its plan, as many as there are workout analyses.
    analyze_plan_adherence: { limit: 6, window: '7 days', enforcement: 'STRICT' }
  },
  SUPPORTER: {
    chat: { limit: 50, window: '4 hours', enforcement: 'STRICT' },
    workout_analysis: { limit: 30, window: '7 days', enforcement: 'STRICT' },
    athlete_profile_generation: { limit: 5, window: '24 hours', enforcement: 'STRICT' },
    goal_suggestions: { limit: 5, window: '24 hours', enforcement: 'STRICT' },
    goal_review: { limit: 5, window: '24 hours', enforcement: 'STRICT' },
    daily_checkin: { limit: 2, window: '1 day', enforcement: 'STRICT', resetType: 'CALENDAR' },
    unified_report_generation: { limit: 5, window: '30 days', enforcement: 'STRICT' },
    nutrition_analysis: { limit: 20, window: '7 days', enforcement: 'STRICT' },
    activity_recommendation: {
      limit: 5,
      window: '1 day',
      enforcement: 'STRICT',
      resetType: 'CALENDAR'
    },
    meal_recommendation: { limit: 10, window: '24 hours', enforcement: 'STRICT' },
    generate_structured_workout: { limit: 20, window: '7 days', enforcement: 'STRICT' },
    wellness_analysis: { limit: 20, window: '7 days', enforcement: 'STRICT' },
    custom_report_generation: { limit: 5, window: '30 days', enforcement: 'STRICT' },
    weekly_plan_generation: { limit: 2, window: '7 days', enforcement: 'STRICT' },
    chat_transcription: { limit: 100, window: '4 hours', enforcement: 'MEASURE' },
    chat_tts: { limit: 100, window: '4 hours', enforcement: 'MEASURE' },
    generate_recommendations: { limit: 10, window: '7 days', enforcement: 'MEASURE' },
    nutrition_log: { limit: 60, window: '24 hours', enforcement: 'MEASURE' },
    score_explanations: { limit: 10, window: '24 hours', enforcement: 'MEASURE' },
    trend_explanation: { limit: 30, window: '24 hours', enforcement: 'MEASURE' },
    nutrition_photo_estimate: { limit: 60, window: '24 hours', enforcement: 'MEASURE' },
    plan_structure: { limit: 20, window: '24 hours', enforcement: 'MEASURE' },
    generate_implementation_guide: { limit: 30, window: '24 hours', enforcement: 'MEASURE' },
    generate_workout_messages: { limit: 30, window: '24 hours', enforcement: 'MEASURE' },
    automatic_workout_analysis: { limit: 30, window: '7 days', enforcement: 'STRICT' },
    analyze_plan_adherence: { limit: 30, window: '7 days', enforcement: 'STRICT' }
  },
  PRO: {
    chat: { limit: 500, window: '4 hours', enforcement: 'STRICT' },
    workout_analysis: { limit: 150, window: '7 days', enforcement: 'STRICT' },
    athlete_profile_generation: { limit: 20, window: '24 hours', enforcement: 'STRICT' },
    goal_suggestions: { limit: 20, window: '24 hours', enforcement: 'STRICT' },
    goal_review: { limit: 20, window: '24 hours', enforcement: 'STRICT' },
    daily_checkin: { limit: 5, window: '1 day', enforcement: 'STRICT', resetType: 'CALENDAR' },
    unified_report_generation: { limit: 20, window: '30 days', enforcement: 'STRICT' },
    nutrition_analysis: { limit: 100, window: '7 days', enforcement: 'STRICT' },
    activity_recommendation: {
      limit: 20,
      window: '1 day',
      enforcement: 'STRICT',
      resetType: 'CALENDAR'
    },
    meal_recommendation: { limit: 50, window: '24 hours', enforcement: 'STRICT' },
    generate_structured_workout: { limit: 250, window: '7 days', enforcement: 'STRICT' },
    wellness_analysis: { limit: 100, window: '7 days', enforcement: 'STRICT' },
    custom_report_generation: { limit: 20, window: '30 days', enforcement: 'STRICT' },
    weekly_plan_generation: { limit: 5, window: '7 days', enforcement: 'STRICT' },
    chat_transcription: { limit: 1000, window: '4 hours', enforcement: 'MEASURE' },
    chat_tts: { limit: 1000, window: '4 hours', enforcement: 'MEASURE' },
    generate_recommendations: { limit: 40, window: '7 days', enforcement: 'MEASURE' },
    nutrition_log: { limit: 200, window: '24 hours', enforcement: 'MEASURE' },
    score_explanations: { limit: 30, window: '24 hours', enforcement: 'MEASURE' },
    trend_explanation: { limit: 100, window: '24 hours', enforcement: 'MEASURE' },
    nutrition_photo_estimate: { limit: 200, window: '24 hours', enforcement: 'MEASURE' },
    plan_structure: { limit: 50, window: '24 hours', enforcement: 'MEASURE' },
    generate_implementation_guide: { limit: 100, window: '24 hours', enforcement: 'MEASURE' },
    generate_workout_messages: { limit: 100, window: '24 hours', enforcement: 'MEASURE' },
    automatic_workout_analysis: { limit: 150, window: '7 days', enforcement: 'STRICT' },
    analyze_plan_adherence: { limit: 150, window: '7 days', enforcement: 'STRICT' }
  }
}

/**
 * Maps legacy or variations of operation names to the canonical QuotaOperation
 */
export function mapOperationToQuota(operation: string): QuotaOperation | null {
  const map: Record<string, QuotaOperation> = {
    chat_ws: 'chat',
    chat_title_generation: 'chat',
    last_3_workouts_analysis: 'workout_analysis',
    weekly_report_generation: 'unified_report_generation',
    last_3_nutrition_analysis: 'nutrition_analysis',
    last_7_nutrition_analysis: 'nutrition_analysis'
  }

  if (map[operation]) return map[operation]

  // Check if it's already a valid QuotaOperation
  const validOps: string[] = [
    'chat',
    'workout_analysis',
    'athlete_profile_generation',
    'goal_suggestions',
    'goal_review',
    'weekly_plan_generation',
    'nutrition_analysis',
    'daily_checkin',
    'custom_report_generation',
    'unified_report_generation',
    'activity_recommendation',
    'meal_recommendation',
    'generate_structured_workout',
    'wellness_analysis',
    'chat_transcription',
    'chat_tts',
    'generate_recommendations',
    'nutrition_log',
    'score_explanations',
    'trend_explanation',
    'nutrition_photo_estimate',
    'plan_structure',
    'generate_implementation_guide',
    'generate_workout_messages',
    'automatic_workout_analysis',
    'analyze_plan_adherence'
  ]

  if (validOps.includes(operation)) return operation as QuotaOperation

  return null
}

/**
 * The logged `LlmUsage` operations that take a unit of an allowance, where they are not just the
 * operation itself. One action of the athlete must log exactly one counted row of its group:
 * supporting calls (chat titles, the draft of an ad-hoc workout) are left out on purpose.
 */
const QUOTA_USAGE_OPERATIONS: Partial<Record<QuotaOperation, string[]>> = {
  generate_structured_workout: ['generate_structured_workout', 'adjust_structured_workout'],
  chat_tts: ['chat_tts', 'chat_tts_preview'],
  nutrition_log: ['LOG_NUTRITION_AI'],
  // One run generates several batches; only the first of them is counted.
  score_explanations: ['nutrition_score_explanation_batch', 'workout_score_explanation_batch'],
  trend_explanation: ['nutrition_trends_explanation', 'workout_trends_explanation']
}

/** The logged `LlmUsage` operations that count against the allowance of `operation`. */
export function quotaUsageOperations(operation: string): string[] {
  const canonical = mapOperationToQuota(operation)
  if (canonical) return QUOTA_USAGE_OPERATIONS[canonical] ?? [canonical]

  return (
    Object.values(QUOTA_USAGE_OPERATIONS).find((group) => group.includes(operation)) ?? [operation]
  )
}

/**
 * Feature codes shared with API clients (mobile app, MCP) so a 429 identifies
 * *what* was limited without parsing operation names or English copy.
 * Operations without a client-facing feature are omitted; clients then fall back
 * to the feature they asked for. Each code belongs to one operation: clients look up an
 * allowance by its code.
 */
export const QUOTA_FEATURE_BY_OPERATION: Partial<Record<QuotaOperation, string>> = {
  chat: 'COACH_CHAT',
  workout_analysis: 'ACTIVITY_ANALYSIS',
  athlete_profile_generation: 'ATHLETE_REPORT',
  daily_checkin: 'DAILY_CHECKIN',
  activity_recommendation: 'READINESS_RECOMMENDATION',
  meal_recommendation: 'MEAL_RECOMMENDATION',
  generate_structured_workout: 'WORKOUT_GENERATION'
}

export function quotaFeatureCode(operation: string): string | null {
  const canonical = mapOperationToQuota(operation)
  if (!canonical) return null
  return QUOTA_FEATURE_BY_OPERATION[canonical] ?? null
}

/** Next paid tier above `tier`, or null when already on the top tier. */
export function getNextTier(tier: SubscriptionTier): 'SUPPORTER' | 'PRO' | null {
  if (tier === 'FREE') return 'SUPPORTER'
  if (tier === 'SUPPORTER') return 'PRO'
  return null
}

/**
 * Lowest tier above `tier` that actually raises the limit for `operation`.
 * Returns null when no higher tier improves it — never point at an upgrade that
 * would not lift the limit the user just hit.
 */
export function resolveUpgradeForOperation(
  operation: string,
  tier: SubscriptionTier
): { nextTier: 'SUPPORTER' | 'PRO'; nextTierLimit: number } | null {
  const canonical = mapOperationToQuota(operation)
  if (!canonical) return null

  const currentLimit = QUOTA_REGISTRY[tier][canonical]?.limit ?? 0
  const candidates: ('SUPPORTER' | 'PRO')[] =
    tier === 'FREE' ? ['SUPPORTER', 'PRO'] : tier === 'SUPPORTER' ? ['PRO'] : []

  for (const candidate of candidates) {
    const limit = QUOTA_REGISTRY[candidate][canonical]?.limit
    if (limit !== undefined && limit > currentLimit) {
      return { nextTier: candidate, nextTierLimit: limit }
    }
  }

  return null
}
