import { formatAthleteIdentity } from '../server/utils/athlete-identity'
import { formatStressScore, WORKOUT_LOAD_SELECT } from '../shared/training-load'
import { hasLoggedIntake, knownIntake } from '../shared/nutrition-intake'
import './init'
import { checkQuota } from '../server/utils/quotas/engine'
import { hasRetriedRunUsage } from '../server/utils/quotas/run-usage'
import { quotaUsageOperations } from '../server/utils/quotas/registry'
import { logger, task } from '@trigger.dev/sdk/v3'
import { prisma } from '../server/utils/db'
import { workoutRepository } from '../server/utils/repositories/workoutRepository'
import { nutritionRepository } from '../server/utils/repositories/nutritionRepository'
import { generateStructuredAnalysis } from '../server/utils/gemini'
import {
  getUserTimezone,
  getStartOfDaysAgoUTC,
  getUserLocalDate,
  formatDateUTC,
  formatUserDate
} from '../server/utils/date'
import { userReportsQueue } from './queues'
import { dispatchTask } from '../server/utils/task-dispatcher'
import { getCurrentTaskExecution, registerTaskHandler } from '../server/utils/task-registry'
import { BACKGROUND_AI_RETRY } from '../server/utils/task-retry'

interface TrendAnalysisSection {
  executive_summary: string
  sections: Array<{
    title: string
    status: string
    analysis_points: string[]
  }>
}

interface BatchedAnalysisResponse {
  [key: string]: TrendAnalysisSection
}

const PERIODS = [7, 14, 30, 90] // Days to analyze
const NUTRITION_METRICS = ['overall', 'macroBalance', 'quality', 'adherence', 'hydration']
const WORKOUT_METRICS = ['overall', 'technical', 'effort', 'pacing', 'execution']
const PERIOD_CONCURRENCY = 4

// Cache expiration: explanations are valid for 24 hours
const EXPIRATION_HOURS = 24

// @ai-sdk/google strips `maxLength`, so the `description` wording is what reaches the
// model (CW-652). Far longer text is shortened after the call (`llm-text-limits.ts`).
const metricSchema = {
  type: 'object',
  properties: {
    executive_summary: {
      type: 'string',
      description: '2-3 sentence overview (max 500 characters)',
      maxLength: 500
    },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description:
              'Short section label of a few words — a heading, not a sentence or a paragraph (max 80 characters)',
            maxLength: 80
          },
          status: {
            type: 'string',
            enum: ['excellent', 'good', 'moderate', 'needs_improvement']
          },
          analysis_points: {
            type: 'array',
            items: {
              type: 'string',
              description: 'One analysis point, 1-2 sentences (max 400 characters)',
              maxLength: 400
            }
          }
        },
        required: ['title', 'status', 'analysis_points']
      }
    }
  },
  required: ['executive_summary', 'sections']
}

function buildMetricsSchema(metrics: string[]) {
  return {
    type: 'object',
    properties: Object.fromEntries(metrics.map((metric) => [metric, metricSchema])),
    required: metrics
  }
}

export const nutritionScoreExplanationSchema = buildMetricsSchema(NUTRITION_METRICS)
export const workoutScoreExplanationSchema = buildMetricsSchema(WORKOUT_METRICS)

function getMetricDisplayName(type: string, metric: string): string {
  const nutritionNames: Record<string, string> = {
    overall: 'Overall Nutrition Quality',
    macroBalance: 'Macronutrient Balance',
    quality: 'Food Quality',
    adherence: 'Goal Adherence',
    hydration: 'Hydration Status'
  }

  const workoutNames: Record<string, string> = {
    overall: 'Overall Workout Performance',
    technical: 'Technical Execution',
    effort: 'Effort Management',
    pacing: 'Pacing Strategy',
    execution: 'Workout Execution'
  }

  return (type === 'nutrition' ? nutritionNames[metric] : workoutNames[metric]) ?? metric
}

type ExplanationUserProfile = {
  language?: string | null
  name?: string | null
  nickname?: string | null
} | null

async function generateUnifiedNutritionAnalysis(
  userId: string,
  period: number,
  summary: any,
  nutrition: any[],
  user: ExplanationUserProfile,
  unit: RunUnit
): Promise<{ analysis: BatchedAnalysisResponse; usageId?: string }> {
  const prompt = `Analyze these nutrition trends for an endurance athlete over the last ${period} days.

SUMMARY STATS:
- Total Logged Days: ${summary.total}
- Overall Score: ${formatScore(summary.avgOverall)}
- Macro Balance: ${formatScore(summary.avgMacroBalance)}
- Quality: ${formatScore(summary.avgQuality)}
- Adherence: ${formatScore(summary.avgAdherence)}
- Hydration: ${formatScore(summary.avgHydration)}
${formatAthleteIdentity(user)}
- Preferred Language: ${user?.language || 'English'} (CRITICAL: ALL analysis and text responses MUST be in this language)

RECENT LOGS:
${nutrition
  .map((n) => {
    const totalMacros = (n.protein || 0) + (n.carbs || 0) + (n.fat || 0)
    const proteinPct = totalMacros > 0 ? (((n.protein || 0) / totalMacros) * 100).toFixed(0) : 0
    const carbsPct = totalMacros > 0 ? (((n.carbs || 0) / totalMacros) * 100).toFixed(0) : 0
    const fatPct = totalMacros > 0 ? (((n.fat || 0) / totalMacros) * 100).toFixed(0) : 0
    return `- ${formatDateUTC(n.date)}: ${knownIntake(n, 'calories') ?? 'N/A '}kcal (P:${proteinPct}% C:${carbsPct}% F:${fatPct}%) Water: ${n.waterMl ? (n.waterMl / 1000).toFixed(1) : 0}L`
  })
  .join('\n')}

INSTRUCTIONS:
Provide a structured analysis for EACH of the following metrics:
${NUTRITION_METRICS.map((m) => `- ${getMetricDisplayName('nutrition', m)} (Key: "${m}")`).join('\n')}

For each metric, provide:
1. An executive summary (2-3 sentences)
2. Detailed analysis sections with status (excellent, good, moderate, needs_improvement)`

  let usageId: string | undefined
  const analysis = await generateStructuredAnalysis<BatchedAnalysisResponse>(
    prompt,
    nutritionScoreExplanationSchema,
    'flash',
    {
      userId,
      operation: 'nutrition_score_explanation_batch',
      entityType: 'ScoreTrendExplanation',
      entityId: unit.runId,
      counted: !unit.isTaken,
      onUsageLogged: (id) => {
        usageId = id
        unit.isTaken = true
      }
    }
  )

  return { analysis, usageId }
}

async function generateUnifiedWorkoutAnalysis(
  userId: string,
  period: number,
  summary: any,
  workouts: any[],
  user: ExplanationUserProfile,
  timezone: string,
  unit: RunUnit
): Promise<{ analysis: BatchedAnalysisResponse; usageId?: string }> {
  const prompt = `Analyze these workout trends for an endurance athlete over the last ${period} days.

SUMMARY STATS:
- Total Workouts: ${summary.total}
- Overall Score: ${formatScore(summary.avgOverall)}
- Technical: ${formatScore(summary.avgTechnical)}
- Effort: ${formatScore(summary.avgEffort)}
- Pacing: ${formatScore(summary.avgPacing)}
- Execution: ${formatScore(summary.avgExecution)}
${formatAthleteIdentity(user)}
- Preferred Language: ${user?.language || 'English'} (CRITICAL: ALL analysis and text responses MUST be in this language)

RECENT WORKOUTS:
${workouts
  .map((w) => {
    return `- ${formatUserDate(w.date, timezone)}: ${w.title} (${w.type}) - ${Math.round(w.durationSec / 60)}min, ${formatStressScore(w) ?? 'TSS: N/A'}, Power: ${w.averageWatts || 'N/A'}W, HR: ${w.averageHr || 'N/A'}bpm, RPE: ${w.rpe || 'N/A'}, Feel: ${w.feel ? w.feel * 2 : 'N/A'}/10`
  })
  .join('\n')}

INSTRUCTIONS:
Provide a structured analysis for EACH of the following metrics:
${WORKOUT_METRICS.map((m) => `- ${getMetricDisplayName('workout', m)} (Key: "${m}")`).join('\n')}

For each metric, provide:
1. An executive summary (2-3 sentences)
2. Detailed analysis sections with status (excellent, good, moderate, needs_improvement)`

  let usageId: string | undefined
  const analysis = await generateStructuredAnalysis<BatchedAnalysisResponse>(
    prompt,
    workoutScoreExplanationSchema,
    'flash',
    {
      userId,
      operation: 'workout_score_explanation_batch',
      entityType: 'ScoreTrendExplanation',
      entityId: unit.runId,
      counted: !unit.isTaken,
      onUsageLogged: (id) => {
        usageId = id
        unit.isTaken = true
      }
    }
  )

  return { analysis, usageId }
}

// Nutrition days are calendar dates, not instants
function firstNutritionDay(timezone: string, period: number) {
  return getUserLocalDate(timezone, getStartOfDaysAgoUTC(timezone, period - 1))
}

/** Over the items that have the score, as the trend charts average it: a missing one is not 0. */
function averageScore(items: any[], key: string): number | null {
  const scores = items.map((item) => item[key]).filter((score) => typeof score === 'number')
  if (scores.length === 0) return null
  return scores.reduce((sum, score) => sum + score, 0) / scores.length
}

const formatScore = (score: number | null | undefined) =>
  score == null ? 'N/A' : `${score.toFixed(1)}/10`

/** Every average is missing: there is nothing to explain. */
const isUnscored = (summary: Record<string, number | null>) =>
  Object.entries(summary).every(([key, value]) => key === 'total' || value === null)

function summarizeNutrition(allNutrition: any[]) {
  // The pages average only days with an overall score, and show no text of another average.
  const scored = allNutrition.filter((n: any) => n.overallScore != null)
  const summary = {
    total: allNutrition.filter((n: any) => n.overallScore != null || hasLoggedIntake(n)).length,
    avgOverall: averageScore(scored, 'overallScore'),
    avgMacroBalance: averageScore(scored, 'macroBalanceScore'),
    avgQuality: averageScore(scored, 'qualityScore'),
    avgAdherence: averageScore(scored, 'adherenceScore'),
    avgHydration: averageScore(scored, 'hydrationScore')
  }
  return isUnscored(summary) ? null : summary
}

function summarizeWorkouts(allWorkouts: any[]) {
  const summary = {
    total: allWorkouts.length,
    avgOverall: averageScore(allWorkouts, 'overallScore'),
    avgTechnical: averageScore(allWorkouts, 'technicalScore'),
    avgEffort: averageScore(allWorkouts, 'effortScore'),
    avgPacing: averageScore(allWorkouts, 'pacingScore'),
    avgExecution: averageScore(allWorkouts, 'executionScore')
  }
  return isUnscored(summary) ? null : summary
}

type GenerateScoreExplanationsPayload = { userId: string; force?: boolean; requestedAt?: string }

/** One run takes one unit of the allowance, however many batches it generates. */
type RunUnit = { runId?: string; isTaken: boolean }

type PendingPeriodTask = {
  type: 'nutrition' | 'workout'
  period: number
  summary: Record<string, number | null>
  recentItems: any[]
  metrics: string[]
}

export async function runGenerateScoreExplanations(
  payload: GenerateScoreExplanationsPayload,
  context?: { runId?: string; attemptNumber?: number }
) {
  const { userId, force, requestedAt } = payload
  // A failed period is skipped, but nothing more may start once the task's deadline has passed.
  const stopAtDeadline = () => getCurrentTaskExecution()?.signal?.throwIfAborted()

  logger.log('='.repeat(60))
  logger.log('🎯 GENERATING SCORE EXPLANATIONS (BATCHED)')
  logger.log('='.repeat(60))
  logger.log(`User ID: ${userId}`)

  const unit: RunUnit = {
    runId: context?.runId,
    // A retry goes on with the unit that the earlier attempt took.
    isTaken:
      !!context?.runId &&
      (await hasRetriedRunUsage({
        userId,
        entityId: context.runId,
        operation: quotaUsageOperations('score_explanations'),
        requestedAt,
        attemptNumber: context.attemptNumber
      }))
  }
  try {
    if (!unit.isTaken) await checkQuota(userId, 'score_explanations')
  } catch (quotaError: any) {
    if (quotaError.statusCode === 429) {
      logger.warn('Score explanation quota exceeded', { userId })
      return { success: false, reason: 'QUOTA_EXCEEDED' }
    }
    throw quotaError
  }

  const timezone = await getUserTimezone(userId)
  const results = { generated: 0, skipped: 0, failed: 0, details: [] as any[] }
  const now = new Date()
  const expiresAt = new Date(now)
  expiresAt.setHours(expiresAt.getHours() + EXPIRATION_HOURS)

  const maxPeriod = Math.max(...PERIODS)
  const maxNutritionStartDate = firstNutritionDay(timezone, maxPeriod)
  const maxWorkoutStartDate = getStartOfDaysAgoUTC(timezone, maxPeriod - 1)

  // Fetch the 90-day datasets, user profile, and valid cached explanations once up front.
  const [allNutrition, allWorkouts, user, validCachedExplanations] = await Promise.all([
    nutritionRepository.getForUser(userId, {
      startDate: maxNutritionStartDate,
      endDate: getUserLocalDate(timezone),
      orderBy: { date: 'desc' },
      select: {
        date: true,
        calories: true,
        protein: true,
        carbs: true,
        fat: true,
        waterMl: true,
        overallScore: true,
        macroBalanceScore: true,
        qualityScore: true,
        adherenceScore: true,
        hydrationScore: true
      }
    }),
    workoutRepository.getForUser(userId, {
      startDate: maxWorkoutStartDate,
      orderBy: { date: 'desc' },
      select: {
        date: true,
        title: true,
        type: true,
        durationSec: true,
        ...WORKOUT_LOAD_SELECT,
        averageWatts: true,
        averageHr: true,
        rpe: true,
        feel: true,
        overallScore: true,
        technicalScore: true,
        effortScore: true,
        pacingScore: true,
        executionScore: true
      }
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { language: true, name: true, nickname: true }
    }),
    !force
      ? prisma.scoreTrendExplanation.findMany({
          where: {
            userId,
            type: { in: ['nutrition', 'workout'] },
            period: { in: PERIODS },
            expiresAt: { gt: now }
          },
          select: { type: true, period: true, metric: true }
        })
      : Promise.resolve([])
  ])

  const cachedMetricsByKey = new Map<string, Set<string>>()
  for (const row of validCachedExplanations) {
    const key = `${row.type}:${row.period}`
    let set = cachedMetricsByKey.get(key)
    if (!set) {
      set = new Set<string>()
      cachedMetricsByKey.set(key, set)
    }
    set.add(row.metric)
  }

  const pendingTasks: PendingPeriodTask[] = []

  logger.log('\n📊 Processing Nutrition...')
  for (const period of PERIODS) {
    const startMs = firstNutritionDay(timezone, period).getTime()
    const periodNutrition = allNutrition.filter((n: any) => new Date(n.date).getTime() >= startMs)
    const summary = summarizeNutrition(periodNutrition)
    if (!summary) {
      logger.log(`  ⏭️  Skipping ${period}d - no data`)
      results.skipped += NUTRITION_METRICS.length
      continue
    }

    if (
      !force &&
      (cachedMetricsByKey.get(`nutrition:${period}`)?.size ?? 0) >= NUTRITION_METRICS.length
    ) {
      logger.log(`  ⏭️  ${period}d Nutrition - all cached`)
      results.skipped += NUTRITION_METRICS.length
      continue
    }

    pendingTasks.push({
      type: 'nutrition',
      period,
      summary,
      recentItems: periodNutrition.filter(hasLoggedIntake).slice(0, 15),
      metrics: NUTRITION_METRICS
    })
  }

  logger.log('\n💪 Processing Workouts...')
  for (const period of PERIODS) {
    const startMs = getStartOfDaysAgoUTC(timezone, period - 1).getTime()
    const periodWorkouts = allWorkouts.filter((w: any) => new Date(w.date).getTime() >= startMs)
    const summary = summarizeWorkouts(periodWorkouts)
    if (!summary) {
      logger.log(`  ⏭️  Skipping ${period}d - no data`)
      results.skipped += WORKOUT_METRICS.length
      continue
    }

    if (
      !force &&
      (cachedMetricsByKey.get(`workout:${period}`)?.size ?? 0) >= WORKOUT_METRICS.length
    ) {
      logger.log(`  ⏭️  ${period}d Workouts - all cached`)
      results.skipped += WORKOUT_METRICS.length
      continue
    }

    pendingTasks.push({
      type: 'workout',
      period,
      summary,
      recentItems: periodWorkouts.slice(0, 15),
      metrics: WORKOUT_METRICS
    })
  }

  const runPeriodTask = async (taskItem: PendingPeriodTask) => {
    const label = taskItem.type === 'nutrition' ? 'Nutrition' : 'Workout'
    logger.log(`  🔄 Generating ${taskItem.period}d ${label} Batch...`)
    try {
      const { analysis, usageId } =
        taskItem.type === 'nutrition'
          ? await generateUnifiedNutritionAnalysis(
              userId,
              taskItem.period,
              taskItem.summary,
              taskItem.recentItems,
              user,
              unit
            )
          : await generateUnifiedWorkoutAnalysis(
              userId,
              taskItem.period,
              taskItem.summary,
              taskItem.recentItems,
              user,
              timezone,
              unit
            )

      const metricsToSave = taskItem.metrics.filter((metric) => Boolean(analysis[metric]))
      await Promise.all(
        metricsToSave.map((metric) => {
          const score = taskItem.summary[`avg${metric.charAt(0).toUpperCase() + metric.slice(1)}`]

          return prisma.scoreTrendExplanation.upsert({
            where: {
              userId_type_period_metric: {
                userId,
                type: taskItem.type,
                period: taskItem.period,
                metric
              }
            },
            create: {
              userId,
              type: taskItem.type,
              period: taskItem.period,
              metric,
              score,
              analysisData: analysis[metric] as any,
              expiresAt,
              llmUsageId: usageId
            },
            update: {
              score,
              analysisData: analysis[metric] as any,
              generatedAt: new Date(),
              expiresAt,
              llmUsageId: usageId
            }
          })
        })
      )
      results.generated += metricsToSave.length
      logger.log(`  ✅ ${taskItem.period}d ${label} Batch Complete`)
    } catch (error) {
      stopAtDeadline()
      logger.error(`  ❌ ${taskItem.period}d ${label} Batch Failed:`, { error })
      results.failed += taskItem.metrics.length
    }
  }

  // Acquire the single quota unit with a leader call first so parallel calls never double-count
  // and a failed leader still lets the next period take the single unit.
  let nextIndex = 0
  while (!unit.isTaken && nextIndex < pendingTasks.length) {
    stopAtDeadline()
    await runPeriodTask(pendingTasks[nextIndex++]!)
  }

  if (nextIndex < pendingTasks.length) {
    const remaining = pendingTasks.slice(nextIndex)
    let cursor = 0
    const workerCount = Math.min(PERIOD_CONCURRENCY, remaining.length)
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < remaining.length) {
          stopAtDeadline()
          const taskItem = remaining[cursor++]!
          await runPeriodTask(taskItem)
        }
      })
    )
  }

  // --- TRIGGER RECOMMENDATIONS ---
  stopAtDeadline()
  logger.log('\n🚀 Triggering Recommendation Generation...')
  await dispatchTask(
    'generate-recommendations',
    { userId, isFollowUp: true, requestedAt: requestedAt ?? now.toISOString() },
    {
      // A retry of this run must not start the recommendations again.
      ...(context?.runId && { id: `score-explanations:${context.runId}` }),
      concurrencyKey: userId,
      tags: [`user:${userId}`]
    }
  )

  return {
    success: results.failed === 0,
    ...results,
    userId
  }
}

registerTaskHandler('generate-score-explanations', runGenerateScoreExplanations)

export const generateScoreExplanationsTask = task({
  id: 'generate-score-explanations',
  retry: BACKGROUND_AI_RETRY,
  // Up to 8 AI calls in a row, each bounded by the 240s request timeout.
  maxDuration: 2100,
  queue: userReportsQueue,
  run: (payload: GenerateScoreExplanationsPayload, { ctx }) =>
    runGenerateScoreExplanations(payload, {
      runId: ctx.run.id,
      attemptNumber: ctx.attempt?.number
    })
})
