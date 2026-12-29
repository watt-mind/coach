import { refuseWrite } from './write-refusal'
import type { McpToolRuntimeContext } from '../mcp/types'
import { tool } from 'ai'
import { z } from 'zod/v3'
import { recommendationRepository } from '../repositories/recommendationRepository'
import { activityRecommendationRepository } from '../repositories/activityRecommendationRepository'
import { formatDateUTC, getUserLocalDate } from '../date'
import { isOutdatedAdvice, OUTDATED_ADVICE_NOTE } from './outdated-advice'
import {
  acceptActivityRecommendation,
  completeProfileRecommendation,
  dismissRecommendation
} from '../recommendation-actions'

function normalizeSportType(type: string | null | undefined): string | undefined {
  if (!type) return undefined
  return type === 'Gym' ? 'WeightTraining' : type
}

/** In a type, a title or a description: the workout is done inside. */
const INDOOR = /virtual|indoor|treadmill|\btrainer\b|ski-?\s?erg/i

const isType = (type: string | undefined, ...parts: string[]) =>
  parts.some((part) => type?.toLowerCase().includes(part))

/** Why a workout can't be done with what the athlete has, or null when nothing speaks against it. */
function getMismatch(
  { type, title, description }: { type?: string; title: string; description: string },
  args: { bike_access?: boolean; gym_access?: boolean; indoor_only?: boolean }
): string | null {
  if (args.bike_access === false && isType(type, 'ride', 'cycl', 'bike')) return 'it needs a bike'
  if (args.gym_access === false && isType(type, 'weight', 'strength')) return 'it needs a gym'
  if (
    args.indoor_only &&
    isType(type, 'gravel', 'mountain', 'trail', 'hik', 'walk', 'ski', 'openwater') &&
    !INDOOR.test([type, title, description].join(' '))
  ) {
    return 'it is an outdoor workout'
  }
  return null
}

function formatActivityRecommendation(rec: {
  id: string
  recommendation: string
  confidence: number
  reasoning: string
  userAccepted?: boolean | null
  analysisJson?: unknown
  plannedWorkout?: {
    id: string
    title: string
    type: string | null
    durationSec: number | null
    tss: number | null
    description: string | null
  } | null
}) {
  const analysis = (rec.analysisJson || {}) as Record<string, any>
  const planned = rec.plannedWorkout
  const modifications = analysis.suggested_modifications

  // Once accepted, the changes are in the planned workout itself.
  if (planned && rec.recommendation !== 'proceed' && !rec.userAccepted) {
    const isRest = rec.recommendation === 'rest'
    if (isRest || (modifications && typeof modifications === 'object')) {
      const { new_title, new_type, new_duration_min, new_tss, description } = modifications ?? {}
      const kept = isRest
        ? { title: 'Rest day', type: 'Rest', duration: undefined, tss: undefined }
        : {
            title: planned.title,
            type: planned.type,
            duration: planned.durationSec ? Math.round(planned.durationSec / 60) : undefined,
            tss: planned.tss ?? undefined
          }
      return {
        source: 'activity_recommendation' as const,
        recommendation_id: rec.id,
        title: new_title || kept.title,
        type: normalizeSportType(new_type || kept.type),
        duration_minutes: new_duration_min ?? kept.duration,
        tss: new_tss ?? kept.tss,
        description: description || rec.recommendation,
        decision: rec.recommendation,
        confidence: rec.confidence,
        reasoning: rec.reasoning,
        planned_workout_id: planned.id,
        replaces: planned.title
      }
    }
  }

  if (planned) {
    return {
      source: 'activity_recommendation' as const,
      recommendation_id: rec.id,
      title: planned.title,
      type: normalizeSportType(planned.type),
      duration_minutes: planned.durationSec ? Math.round(planned.durationSec / 60) : undefined,
      tss: planned.tss ?? undefined,
      description: planned.description || rec.recommendation,
      decision: rec.recommendation,
      confidence: rec.confidence,
      reasoning: rec.reasoning,
      planned_workout_id: planned.id
    }
  }

  if (modifications && typeof modifications === 'object') {
    return {
      source: 'activity_recommendation' as const,
      recommendation_id: rec.id,
      title: modifications.new_title || 'Suggested workout',
      type: normalizeSportType(
        modifications.new_type || analysis.suggested_type || analysis.workout_type
      ),
      duration_minutes:
        typeof modifications.new_duration_min === 'number'
          ? modifications.new_duration_min
          : undefined,
      tss: typeof modifications.new_tss === 'number' ? modifications.new_tss : undefined,
      description: modifications.description || rec.recommendation,
      decision: rec.recommendation,
      confidence: rec.confidence,
      reasoning: rec.reasoning
    }
  }

  return {
    source: 'activity_recommendation' as const,
    recommendation_id: rec.id,
    title: rec.recommendation,
    description: rec.reasoning,
    decision: rec.recommendation,
    confidence: rec.confidence,
    reasoning: rec.reasoning
  }
}

/**
 * The chat model must name the version of a profile recommendation that the athlete saw. MCP clients
 * may not send it yet, and approvals that are already open run without this check.
 */
const acceptSchema = <T extends z.ZodRawShape>(
  mcpContext: McpToolRuntimeContext | undefined,
  shape: T
) => {
  const schema = z.object(shape)
  return (mcpContext
    ? schema
    : schema.refine((input) => input.source !== 'profile' || !!input.generated_at, {
        message:
          'A profile recommendation needs generated_at: the generatedAt of the version the user saw'
      })) as unknown as typeof schema
}

export const recommendationTools = (
  userId: string,
  timezone: string,
  mcpContext?: McpToolRuntimeContext
) => ({
  recommend_workout: tool({
    description:
      'Recommend a specific workout based on the users goal and availability. This is read-only and does not create, schedule, publish, or sync a workout. If the user asks to generate, create, schedule, send, or sync a workout, use create_planned_workout instead.',
    inputSchema: z.object({
      day_of_week: z
        .number()
        .int()
        .min(0)
        .max(6)
        .describe('The day the user asks about: 0=Sunday, 1=Monday...'),
      morning: z.boolean().optional(),
      afternoon: z.boolean().optional(),
      evening: z.boolean().optional(),
      bike_access: z.boolean().optional(),
      gym_access: z.boolean().optional(),
      indoor_only: z.boolean().optional(),
      notes: z.string().optional()
    }),
    execute: async (args) => {
      const today = getUserLocalDate(timezone)
      const daysAhead = (args.day_of_week - today.getUTCDay() + 7) % 7
      const day = new Date(today.getTime() + daysAhead * 86_400_000)
      const date = formatDateUTC(day)
      const activityRec = await activityRecommendationRepository.findToday(userId, day)

      if (activityRec && activityRec.status === 'COMPLETED') {
        const recommendation = formatActivityRecommendation(activityRec)
        if (await isOutdatedAdvice(userId, activityRec, timezone)) {
          return {
            date,
            created: false,
            synced: false,
            note: OUTDATED_ADVICE_NOTE,
            next_action:
              'Say that the advice is out of date and do not offer to accept it. The user can get new advice on the Today page, or you can suggest a workout yourself and use create_planned_workout if the user wants it on the calendar.',
            recommendation
          }
        }
        const hasModifications = !!(activityRec.analysisJson as any)?.suggested_modifications
        const mismatch = getMismatch(recommendation, args)
        if (mismatch) {
          return {
            created: false,
            synced: false,
            success: false,
            date,
            error: `The recommendation for ${date} is "${recommendation.title}", but ${mismatch}, so it does not fit what the user asked for.`,
            next_action:
              'Say that the recommendation does not fit, suggest an alternative yourself, and use create_planned_workout if the user wants it on the calendar.'
          }
        }
        return {
          date,
          created: false,
          synced: false,
          ...(args.indoor_only && {
            note: 'The user has to stay indoors: say how to do this workout there, for example on a trainer or a treadmill.'
          }),
          next_action:
            'replaces' in recommendation && !hasModifications
              ? 'This is only a recommendation, and accept_recommendation cannot apply it. If the user wants to rest, ask whether to move the planned workout with reschedule_planned_workout, skip it with skip_planned_workout or remove it with delete_planned_workout, and pass the planned_workout_id as workout_id.'
              : 'replaces' in recommendation
                ? 'This is only a recommendation. To change the planned workout this way, call accept_recommendation with the recommendation_id.'
                : 'planned_workout_id' in recommendation
                  ? 'This session is already on the calendar, so do not create it again. To change or publish it, pass the planned_workout_id as workout_id to the planned-workout tools.'
                  : 'This is only a recommendation. To put it on the calendar or publish it to Intervals.icu, call create_planned_workout with these details.',
          recommendation
        }
      }

      const recs = await recommendationRepository.list(userId, {
        status: 'ACTIVE',
        limit: 10,
        select: {
          id: true,
          generatedAt: true,
          title: true,
          description: true,
          category: true,
          metric: true,
          priority: true,
          isPinned: true
        }
      })

      if (recs.length > 0) {
        const pinned = recs.find((rec) => rec.isPinned)
        const selected = pinned || recs[0]
        if (!selected) {
          return {
            created: false,
            synced: false,
            success: false,
            error:
              'No workout recommendation is available yet. Use list_pending_recommendations or wait for the daily readiness analysis to complete.',
            next_action:
              'If the user wants a workout on the calendar, ask clarifying questions and use create_planned_workout once sport, duration, and date are clear.'
          }
        }
        return {
          created: false,
          synced: false,
          note: `There is no workout recommendation for ${date}. This is general training advice: it is not made for that day, and it was not checked against the user's time, equipment or place.`,
          next_action:
            'Say that it is general advice. If the user wants a workout for that day, suggest one that fits what they asked for and use create_planned_workout to put it on the calendar.',
          recommendation: {
            source: 'profile_recommendation' as const,
            recommendation_id: selected.id,
            generatedAt: selected.generatedAt,
            title: selected.title,
            description: selected.description,
            category: selected.category,
            metric: selected.metric,
            priority: selected.priority,
            notes: args.notes || undefined
          }
        }
      }

      return {
        created: false,
        synced: false,
        success: false,
        error:
          'No workout recommendation is available yet. Use list_pending_recommendations or wait for the daily readiness analysis to complete.',
        next_action:
          'If the user wants a workout on the calendar, ask clarifying questions and use create_planned_workout once sport, duration, and date are clear.'
      }
    }
  }),

  get_recommendation_details: tool({
    description:
      'Get full details of a specific AI recommendation, a daily workout recommendation or a profile recommendation.',
    inputSchema: z.object({
      recommendation_id: z.string()
    }),
    execute: async ({ recommendation_id }) => {
      const rec = await recommendationRepository.findById(recommendation_id, userId)
      if (rec) {
        const { history: _history, ...current } = rec
        return current
      }

      const activityRec = await activityRecommendationRepository.findById(recommendation_id, userId)
      if (!activityRec) return { error: 'Recommendation not found' }
      return {
        ...formatActivityRecommendation(activityRec),
        ...((await isOutdatedAdvice(userId, activityRec, timezone)) && {
          note: OUTDATED_ADVICE_NOTE
        }),
        date: formatDateUTC(activityRec.date),
        status: activityRec.status,
        accepted: activityRec.userAccepted ?? false
      }
    }
  }),

  list_pending_recommendations: tool({
    description: 'List current pending recommendations for the user.',
    inputSchema: z.object({
      status: z.string().optional().default('ACTIVE'), // Changed default to ACTIVE as pending doesn't exist in schema defaults
      priority: z.string().optional(),
      limit: z.number().optional().default(5)
    }),
    execute: async ({ status = 'ACTIVE', priority, limit = 5 }) => {
      const recs = await recommendationRepository.list(userId, {
        status,
        priority,
        limit: limit + 1,
        select: {
          id: true,
          title: true,
          description: true,
          category: true,
          metric: true,
          priority: true,
          status: true,
          isPinned: true,
          sourceType: true,
          generatedAt: true,
          completedAt: true
        }
      })

      const recommendations = recs.slice(0, limit)
      return { count: recommendations.length, recommendations, has_more: recs.length > limit }
    }
  }),

  accept_recommendation: tool({
    description:
      'Accept a daily activity recommendation or complete a profile recommendation. Activity recommendations update or create the planned workout for that day.',
    inputSchema: acceptSchema(mcpContext, {
      recommendation_id: z.string().describe('Recommendation ID'),
      source: z
        .enum(['activity', 'profile'])
        .optional()
        .describe(
          'Defaults to activity, a daily workout suggestion. Pass profile for one from list_pending_recommendations.'
        ),
      generated_at: z
        .string()
        .optional()
        .describe(
          'For a profile recommendation: its generatedAt, copied exactly from the version you showed the user. If it was updated since, nothing is changed: read it again and show the new version.'
        )
    }),
    needsApproval: async () => true,
    execute: async ({ recommendation_id, source = 'activity', generated_at }) => {
      if (source === 'profile') {
        return completeProfileRecommendation(userId, recommendation_id, generated_at)
      }
      // An approval can be given days later, and would then change a day that is over.
      const rec = await activityRecommendationRepository.findById(recommendation_id, userId)
      if (rec && rec.date < getUserLocalDate(timezone)) {
        return refuseWrite({
          success: false,
          error: `This recommendation was for ${formatDateUTC(rec.date)}, which is over. Nothing was changed.`
        })
      }
      return acceptActivityRecommendation(userId, recommendation_id)
    }
  }),

  dismiss_recommendation: tool({
    description: 'Dismiss a pending activity or profile recommendation.',
    inputSchema: z.object({
      recommendation_id: z.string().describe('Recommendation ID'),
      source: z.enum(['activity', 'profile']).default('profile').describe('Recommendation source')
    }),
    needsApproval: async () => true,
    execute: async ({ recommendation_id, source }) =>
      dismissRecommendation(userId, recommendation_id, source)
  })
})
