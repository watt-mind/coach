import { describeIntakeLevel } from '../server/utils/nutrition/intake-level'
import { NUTRITION_SAFETY_RULES } from '../server/utils/coach-safety'
import { loadDietaryRestrictions } from '../server/utils/nutrition/dietary-restrictions'
import { formatAthleteIdentity, type AthleteIdentity } from '../server/utils/athlete-identity'
import { isDeepStrictEqual } from 'node:util'
import type { Nutrition } from '@prisma/client'
import './init'
import { AbortTaskRunError, logger, task } from '@trigger.dev/sdk/v3'
import { prisma } from '../server/utils/db'
import { generateStructuredAnalysis } from '../server/utils/gemini'
import { nutritionRepository } from '../server/utils/repositories/nutritionRepository'
import { metabolicService } from '../server/utils/services/metabolicService'
import { userAnalysisQueue } from './queues'
import {
  getUserTimezone,
  formatUserDate,
  formatDateUTC,
  formatUserTime,
  parseDateTimeInTimezone,
  getStartOfLocalDateUTC,
  getEndOfLocalDateUTC,
  getUserLocalDate
} from '../server/utils/date'
import { getUserAiSettings } from '../server/utils/ai-user-settings'
import { checkQuota } from '../server/utils/quotas/engine'
import { releaseRunUsage } from '../server/utils/quotas/run-usage'
import { hasChangedTargets } from '../server/utils/nutrition/analysis-targets'
import { isSameDayIntake } from '../server/utils/nutrition/same-intake'
import { holdsNutrients } from '../server/utils/nutrition/totals'
import { noteText } from '../shared/analysis-status'
import { formatStressScore, WORKOUT_LOAD_SELECT } from '../shared/training-load'
import { hasNutritionData, knownIntake } from '../shared/nutrition-intake'

import { registerTaskHandler } from '../server/utils/task-registry'
import { userAllowsAutomaticAi } from '../server/utils/ai-consent'
import {
  BACKGROUND_AI_RETRY,
  isRetryAttempt,
  type TaskAttemptContext
} from '../server/utils/task-retry'
import {
  ANALYSIS_RESULT_STATUSES,
  getFailedAttemptStatus,
  getOwnedAnalysisStatuses,
  getStartableAnalysisStatuses,
  SUPERSEDED_RUN_RESULT
} from '../server/utils/analysis-run'

interface NutritionAnalysis {
  type: string
  title: string
  date: string
  executive_summary: string
  data_completeness: {
    status: 'complete' | 'mostly_complete' | 'partial' | 'incomplete'
    confidence: number
    missing_meals?: string[]
    reasoningText: string
  }
  sections: Array<{
    title: string
    status: string
    status_label?: string
    analysis_points: string[]
  }>
  recommendations: Array<{
    title: string
    description: string
    priority: 'high' | 'medium' | 'low'
  }>
  strengths: string[]
  areas_for_improvement: string[]
  /** Only the scores that the data of the day supports. */
  scores?: Partial<Record<ScoreKey, number> & Record<`${ScoreKey}_explanation`, string>>
}

const SCORES = {
  overall: 'Holistic assessment of nutrition quality (consider all factors and data completeness)',
  macro_balance: 'Appropriateness of protein/carbs/fat ratios for an athlete',
  quality: 'Food quality, variety, and nutrient density',
  adherence: 'How well did they stick to their goals and targets?',
  hydration: 'Adequacy of water intake'
}
type ScoreKey = keyof typeof SCORES
const SCORE_KEYS = Object.keys(SCORES) as ScoreKey[]
const scoreName = (key: ScoreKey) =>
  key.replace(/(^|_)(\w)/g, (_match, gap, letter) => (gap && ' ') + letter.toUpperCase())

// Analysis schema for nutrition
const nutritionAnalysisSchema = {
  type: 'object',
  properties: {
    type: {
      type: 'string',
      description: 'Type of analysis: nutrition',
      enum: ['nutrition']
    },
    title: {
      type: 'string',
      description: 'Title of the analysis'
    },
    date: {
      type: 'string',
      description: 'Date of the nutrition entry'
    },
    executive_summary: {
      type: 'string',
      description:
        '2-3 sentence high-level summary of key findings about nutrition quality and completeness'
    },
    data_completeness: {
      type: 'object',
      description: 'Assessment of whether the user logged their full day',
      properties: {
        status: {
          type: 'string',
          enum: ['complete', 'mostly_complete', 'partial', 'incomplete'],
          description: 'Overall completeness status'
        },
        confidence: {
          type: 'number',
          description: 'Confidence level (0-1) that the data represents a full day'
        },
        missing_meals: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of likely missing meals or gaps'
        },
        reasoningText: {
          type: 'string',
          description: 'Explanation of completeness assessment'
        }
      },
      required: ['status', 'confidence', 'reasoningText']
    },
    sections: {
      type: 'array',
      description: 'Analysis sections with status and points',
      items: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Section title (e.g., Macro Balance, Calorie Adherence)'
          },
          status: {
            type: 'string',
            description: 'Overall assessment',
            enum: ['excellent', 'good', 'moderate', 'needs_improvement', 'poor']
          },
          status_label: {
            type: 'string',
            description: 'Display label for status'
          },
          analysis_points: {
            type: 'array',
            description: 'Detailed analysis points for this section',
            items: {
              type: 'string'
            }
          }
        },
        required: ['title', 'status', 'analysis_points']
      }
    },
    recommendations: {
      type: 'array',
      description: 'Actionable recommendations',
      items: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Recommendation title'
          },
          description: {
            type: 'string',
            description: 'Detailed recommendation'
          },
          priority: {
            type: 'string',
            description: 'Priority level',
            enum: ['high', 'medium', 'low']
          }
        },
        required: ['title', 'description']
      }
    },
    strengths: {
      type: 'array',
      description: 'Key strengths identified',
      items: {
        type: 'string'
      }
    },
    areas_for_improvement: {
      type: 'array',
      description: 'Areas needing improvement',
      items: {
        type: 'string'
      }
    },
    scores: {
      type: 'object',
      description:
        'Nutrition quality scores on 1-10 scale for tracking over time, with detailed explanations',
      properties: {
        overall: {
          type: 'number',
          description: 'Overall nutrition quality (1-10)',
          minimum: 1,
          maximum: 10
        },
        overall_explanation: {
          type: 'string',
          description:
            "Detailed explanation of overall nutrition quality: key factors affecting score, what's working well, and 2-3 specific actionable improvements (e.g., 'Add more vegetables', 'Increase protein at breakfast')"
        },
        macro_balance: {
          type: 'number',
          description: 'Macronutrient distribution appropriateness (1-10)',
          minimum: 1,
          maximum: 10
        },
        macro_balance_explanation: {
          type: 'string',
          description:
            "Macro distribution analysis: current ratios vs optimal for training, which macros need adjustment, and specific recommendations (e.g., 'Increase carbs to 5g/kg on training days')"
        },
        quality: {
          type: 'number',
          description: 'Food quality and nutrient density (1-10)',
          minimum: 1,
          maximum: 10
        },
        quality_explanation: {
          type: 'string',
          description:
            'Food quality assessment: processed vs whole foods ratio, nutrient density observations, and suggestions for higher quality choices'
        },
        adherence: {
          type: 'number',
          description: 'Adherence to goals and targets (1-10)',
          minimum: 1,
          maximum: 10
        },
        adherence_explanation: {
          type: 'string',
          description:
            'Goal adherence analysis: how well targets are being met, patterns in over/under eating, and strategies to improve consistency'
        },
        hydration: {
          type: 'number',
          description: 'Hydration adequacy (1-10)',
          minimum: 1,
          maximum: 10
        },
        hydration_explanation: {
          type: 'string',
          description:
            "Hydration status analysis: daily water intake vs needs, timing of hydration, and specific recommendations to optimize (e.g., 'Drink 500ml upon waking', 'Increase water during training')"
        }
      },
      required: [
        'overall',
        'overall_explanation',
        'macro_balance',
        'macro_balance_explanation',
        'quality',
        'quality_explanation',
        'adherence',
        'adherence_explanation',
        'hydration',
        'hydration_explanation'
      ]
    },
    metrics_summary: {
      type: 'object',
      description: 'Key metrics at a glance',
      properties: {
        calories: { type: 'number' },
        calories_goal: { type: 'number' },
        protein_g: { type: 'number' },
        carbs_g: { type: 'number' },
        fat_g: { type: 'number' },
        water_l: { type: 'number' }
      }
    }
  },
  required: ['type', 'title', 'executive_summary', 'data_completeness', 'sections', 'scores']
}

const mealItemsOf = (day: any, meal: string): any[] =>
  // Plain drinks are saved with the snacks. They count in the water of the day, not as a meal.
  (Array.isArray(day[meal]) ? day[meal] : []).filter(
    (item: any) => item?.entryType !== 'HYDRATION' || holdsNutrients(item)
  )

/** The scores that what was logged on the day can support. */
function getSupportedScores(day: any): ScoreKey[] {
  const macros = ['protein', 'carbs', 'fat'] as const
  const fields = ['calories', ...macros] as const
  const hasFoods = MEALS.some((meal) => mealItemsOf(day, meal).length > 0)
  const isSupported: Record<ScoreKey, boolean> = {
    overall: hasFoods || fields.some((field) => knownIntake(day, field) !== null),
    macro_balance: macros.every((macro) => knownIntake(day, macro) !== null),
    quality: hasFoods,
    adherence: fields.some(
      (field) => knownIntake(day, field) !== null && (day[`${field}_goal`] ?? 0) > 0
    ),
    hydration: day.water_ml > 0
  }
  return SCORE_KEYS.filter((key) => isSupported[key])
}

function buildAnalysisSchema(supported: ScoreKey[]) {
  const { scores, ...properties } = nutritionAnalysisSchema.properties
  if (supported.length === 0) {
    const required = nutritionAnalysisSchema.required.filter((key) => key !== 'scores')
    return { ...nutritionAnalysisSchema, properties, required }
  }
  const keys = supported.flatMap((key) => [key, `${key}_explanation` as const])
  return {
    ...nutritionAnalysisSchema,
    properties: {
      ...properties,
      scores: {
        ...scores,
        properties: Object.fromEntries(keys.map((key) => [key, scores.properties[key]])),
        required: keys
      }
    }
  }
}

// NOT_STARTED is left out: it means the entry was reset while this run was generating
const RESULT_STATUSES = ANALYSIS_RESULT_STATUSES.filter((status) => status !== 'NOT_STARTED')

/** What the answer is compared with before it is saved, and an edit can change without a new status. */
const comparedValues = ({ notes, caloriesGoal, proteinGoal, carbsGoal, fatGoal }: Nutrition) => ({
  notes,
  caloriesGoal,
  proteinGoal,
  carbsGoal,
  fatGoal
})

const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks']

const OPERATION = 'nutrition_analysis'

export async function runAnalyzeNutrition(
  payload: { nutritionId: string; source?: 'AUTOMATIC' },
  context?: TaskAttemptContext
) {
  const { nutritionId } = payload

  logger.log('Starting nutrition analysis', { nutritionId })

  // An edit during the run resets the status, which must then stay as it is
  const endWithStatus = (aiAnalysisStatus: string) =>
    nutritionRepository.updateAnalysis(nutritionId, ['PROCESSING'], { aiAnalysisStatus })

  // An attempt that ends without a saved analysis takes nothing from the allowance
  let usage: { userId: string; usageId: string } | undefined
  const releaseUsage = async () => {
    if (usage) await releaseRunUsage({ ...usage, operation: OPERATION })
    usage = undefined
  }

  let claimed = false
  try {
    // Only a later attempt of the same job may continue what is PROCESSING. Another queued job finds
    // the entry claimed or done, and stops before it costs a call to the model. NOT_STARTED is an
    // automatic run, or an entry whose food changed while the job was waiting.
    claimed = await nutritionRepository.updateAnalysis(
      nutritionId,
      isRetryAttempt(context) ? getStartableAnalysisStatuses(context) : ['NOT_STARTED', 'PENDING'],
      { aiAnalysisStatus: 'PROCESSING' }
    )
    if (!claimed) {
      if (!isRetryAttempt(context) && !(await nutritionRepository.getByIdInternal(nutritionId))) {
        throw new AbortTaskRunError('Nutrition record not found')
      }
      logger.log('Nutrition analysis was taken over by a newer run', { nutritionId })
      return SUPERSEDED_RUN_RESULT
    }

    // Fetch the nutrition record
    const nutrition = await nutritionRepository.getByIdInternal(nutritionId)

    if (!nutrition) {
      throw new AbortTaskRunError('Nutrition record not found')
    }

    if (payload.source === 'AUTOMATIC') {
      if (!(await userAllowsAutomaticAi(nutrition.userId))) {
        logger.log('Skipping nutrition analysis: AI permission withdrawn', { nutritionId })
        await endWithStatus('NOT_STARTED')
        return { success: true, skipped: true, reason: 'AI_PERMISSION_WITHDRAWN' }
      }
      // Turned off while the run was waiting.
      if (!(await getUserAiSettings(nutrition.userId)).aiAutoAnalyzeNutrition) {
        await endWithStatus('NOT_STARTED')
        return { success: true, skipped: true, reason: 'TURNED_OFF' }
      }
    }

    const timezone = await getUserTimezone(nutrition.userId)
    const today = getUserLocalDate(timezone)

    // 1. Skip if future date
    if (nutrition.date > today) {
      logger.log('Skipping nutrition analysis for future date', {
        nutritionId,
        date: nutrition.date,
        today
      })
      await endWithStatus('NOT_STARTED')
      return { success: true, skipped: true, reason: 'FUTURE_DATE' }
    }

    // 2. Check for data presence (nutrition, water, notes)
    const dayKey = formatDateUTC(nutrition.date)
    const readWorkouts = () =>
      prisma.workout.findMany({
        where: {
          userId: nutrition.userId,
          date: {
            gte: getStartOfLocalDateUTC(timezone, dayKey),
            lte: getEndOfLocalDateUTC(timezone, dayKey)
          },
          isDuplicate: false
        },
        orderBy: { date: 'asc' },
        select: { title: true, type: true, durationSec: true, ...WORKOUT_LOAD_SELECT }
      })
    const workouts = await readWorkouts()

    if (!hasNutritionData(nutrition) && workouts.length === 0) {
      logger.log('Skipping nutrition analysis for empty day', {
        nutritionId,
        date: nutrition.date
      })
      // Use a specific status for empty days so they don't keep getting picked up
      await endWithStatus('SKIPPED_EMPTY')
      return { success: true, skipped: true, reason: 'EMPTY_DAY' }
    }

    // Check Quota
    try {
      await checkQuota(nutrition.userId, OPERATION)
    } catch (quotaError: any) {
      if (quotaError.statusCode === 429) {
        logger.warn('Nutrition analysis quota exceeded', {
          userId: nutrition.userId,
          nutritionId
        })
        await endWithStatus('QUOTA_EXCEEDED')
        return { success: false, reason: 'QUOTA_EXCEEDED' }
      }
      throw quotaError
    }

    logger.log('Nutrition data fetched', {
      nutritionId,
      date: nutrition.date
    })

    const [user, aiSettings, restrictions] = await Promise.all([
      prisma.user.findUnique({
        where: { id: nutrition.userId },
        select: { language: true, weight: true }
      }),
      getUserAiSettings(nutrition.userId),
      loadDietaryRestrictions(nutrition.userId)
    ])

    // Check if nutrition tracking is disabled
    if (!aiSettings.nutritionTrackingEnabled) {
      logger.log('Nutrition tracking is disabled for this user. Skipping analysis.', {
        nutritionId,
        userId: nutrition.userId
      })
      await endWithStatus('NOT_STARTED')
      return {
        success: true,
        skipped: true,
        reason: 'Nutrition tracking disabled'
      }
    }

    logger.log('Using AI settings', {
      model: aiSettings.aiModelPreference,
      persona: aiSettings.aiPersona
    })

    // Build comprehensive nutrition data for analysis
    const nutritionData = buildNutritionAnalysisData(nutrition)
    if (nutritionData.water_ml) {
      nutritionData.water_goal_ml = await dailyFluidTarget(nutrition)
    }

    nutritionData.workouts = workouts
    const supportedScores = getSupportedScores(nutritionData)

    // Generate the prompt
    const prompt = buildNutritionAnalysisPrompt(
      nutritionData,
      supportedScores,
      timezone,
      aiSettings.aiPersona,
      user?.language || 'English',
      aiSettings,
      `${restrictions}${describeIntakeLevel([nutrition], user?.weight, getUserLocalDate(timezone))}`
    )

    logger.log(`Generating structured analysis with Gemini (${aiSettings.aiModelPreference})`)

    // Generate structured JSON analysis
    const structuredAnalysis = await generateStructuredAnalysis<NutritionAnalysis>(
      prompt,
      buildAnalysisSchema(supportedScores),
      aiSettings.aiModelPreference,
      {
        userId: nutrition.userId,
        operation: OPERATION,
        entityType: 'Nutrition',
        entityId: nutrition.id,
        onUsageLogged: (usageId) => {
          usage = { userId: nutrition.userId, usageId }
        }
      }
    )

    // The schema allows an empty text, which must not replace an earlier analysis.
    if (!structuredAnalysis.executive_summary?.trim()) {
      throw new Error('The AI returned an empty nutrition analysis')
    }

    // The model can answer with a score that it was not asked for.
    const scoreOf = (key: ScoreKey) =>
      supportedScores.includes(key) ? (structuredAnalysis.scores?.[key] ?? null) : null
    const explanationOf = (key: ScoreKey) =>
      supportedScores.includes(key)
        ? (structuredAnalysis.scores?.[`${key}_explanation`] ?? null)
        : null
    if (structuredAnalysis.scores) {
      structuredAnalysis.scores = Object.fromEntries(
        supportedScores
          .flatMap((key) => [
            [key, scoreOf(key)],
            [`${key}_explanation`, explanationOf(key)]
          ])
          .filter(([, value]) => value !== null)
      )
    }

    // Also generate markdown for fallback/export
    const markdownAnalysis = convertStructuredToMarkdown(structuredAnalysis)

    logger.log('Analysis generated successfully', {
      sections: structuredAnalysis.sections?.length || 0,
      recommendations: structuredAnalysis.recommendations?.length || 0,
      completeness: structuredAnalysis.data_completeness?.status
    })

    const result = {
      // Both formats, including scores and explanations
      aiAnalysis: markdownAnalysis,
      aiAnalysisJson: structuredAnalysis as any,
      aiAnalysisStatus: 'COMPLETED',
      aiAnalyzedAt: new Date(),
      // Store scores for easy querying and tracking. Null takes away that of an earlier analysis.
      overallScore: scoreOf('overall'),
      macroBalanceScore: scoreOf('macro_balance'),
      qualityScore: scoreOf('quality'),
      adherenceScore: scoreOf('adherence'),
      hydrationScore: scoreOf('hydration'),
      // Store explanations for user guidance
      nutritionalBalanceExplanation: explanationOf('overall'),
      calorieAdherenceExplanation: explanationOf('adherence'),
      macroDistributionExplanation: explanationOf('macro_balance'),
      hydrationStatusExplanation: explanationOf('hydration'),
      timingOptimizationExplanation: explanationOf('quality')
    }
    let current = await nutritionRepository.getByIdInternal(nutritionId)
    let saved = false
    while (!saved) {
      // Food changed during the generation resets the status, so that this result is not saved
      if (!current || !isSameDayIntake(current, nutrition)) {
        logger.log('Nutrition changed during the analysis; dropping the result', { nutritionId })
        await releaseUsage()
        return SUPERSEDED_RUN_RESULT
      }

      // Neither is an answer about other targets, training or notes, which do not reset the status
      if (
        hasChangedTargets(nutrition, current) ||
        noteText(current.notes) !== noteText(nutrition.notes) ||
        JSON.stringify(await readWorkouts()) !== JSON.stringify(workouts)
      ) {
        logger.log('The day changed during the analysis; dropping the result', { nutritionId })
        await nutritionRepository.markAnalysisOutdated(nutritionId, ['PROCESSING'])
        if (payload.source === 'AUTOMATIC') {
          // Only this status lets the next import start the analysis that the day never got
          await nutritionRepository.updateAnalysis(nutritionId, ['OUTDATED'], {
            aiAnalysisStatus: 'NOT_STARTED'
          })
        }
        await releaseUsage()
        return SUPERSEDED_RUN_RESULT
      }

      // With what was compared above, as a note can still be replaced before this
      const compared = comparedValues(current)
      saved = await nutritionRepository.updateAnalysis(
        nutritionId,
        RESULT_STATUSES,
        result,
        compared
      )
      if (saved) break

      current = await nutritionRepository.getByIdInternal(nutritionId)
      if (current && isDeepStrictEqual(comparedValues(current), compared)) {
        logger.log('Nutrition analysis was taken over by a newer run', { nutritionId })
        await releaseUsage()
        return SUPERSEDED_RUN_RESULT
      }
    }

    usage = undefined
    logger.log('Analysis saved to database')

    return {
      success: true,
      nutritionId,
      analysisLength: markdownAnalysis.length,
      sectionsCount: structuredAnalysis.sections?.length || 0
    }
  } catch (error) {
    logger.error('Error analyzing nutrition', { error, nutritionId })
    await releaseUsage()

    if (nutritionId) {
      await nutritionRepository
        .updateAnalysis(nutritionId, getOwnedAnalysisStatuses(context, claimed), {
          aiAnalysisStatus: getFailedAttemptStatus(error, context)
        })
        .catch((statusError) => {
          logger.warn('Failed to store the failed nutrition analysis', { nutritionId, statusError })
        })
    }

    throw error
  }
}

registerTaskHandler('analyze-nutrition', runAnalyzeNutrition)

export const analyzeNutritionTask = task({
  id: 'analyze-nutrition',
  retry: BACKGROUND_AI_RETRY,
  maxDuration: 300,
  queue: userAnalysisQueue,
  run: async (payload: { nutritionId: string; source?: 'AUTOMATIC' }, context) => {
    return runAnalyzeNutrition(payload, context)
  }
})

/** The fluid goal of the day, as the day's page shows it. */
async function dailyFluidTarget(nutrition: any): Promise<number | undefined> {
  const stored = Number(nutrition.fuelingPlan?.dailyTotals?.fluid)
  if (stored > 0) return stored
  try {
    const computed = await metabolicService.calculateFuelingPlanForDate(
      nutrition.userId,
      nutrition.date,
      { persist: false }
    )
    return Number((computed.plan as any)?.dailyTotals?.fluid) || undefined
  } catch (error) {
    logger.warn('No fluid target for the nutrition analysis', { nutritionId: nutrition.id, error })
    return undefined
  }
}

function buildNutritionAnalysisData(nutrition: any) {
  const data: any = {
    id: nutrition.id,
    date: nutrition.date,
    calories: nutrition.calories,
    calories_goal: nutrition.caloriesGoal,
    protein: nutrition.protein,
    protein_goal: nutrition.proteinGoal,
    carbs: nutrition.carbs,
    carbs_goal: nutrition.carbsGoal,
    fat: nutrition.fat,
    fat_goal: nutrition.fatGoal,
    fiber: nutrition.fiber,
    sugar: nutrition.sugar,
    water_ml: nutrition.waterMl,
    notes: nutrition.notes
  }

  // Extract meal data
  if (nutrition.breakfast) data.breakfast = nutrition.breakfast
  if (nutrition.lunch) data.lunch = nutrition.lunch
  if (nutrition.dinner) data.dinner = nutrition.dinner
  if (nutrition.snacks) data.snacks = nutrition.snacks

  return data
}

/** The portion of a logged item, in the words of the app or import that logged it. */
function describePortion(item: any): string {
  const quantity = String(item.quantity ?? '').trim()
  if (!(Number(item.amount) > 0)) {
    return quantity || (Number(item.water_ml) > 0 ? `${item.water_ml} ml` : '')
  }
  if (item.unit) return `${item.amount} ${item.unit}`
  // Yazio counts the servings of a product apart; its amount is their weight
  if (item.product_id) {
    const servings =
      item.serving && item.serving_quantity ? `${item.serving_quantity} x ${item.serving}, ` : ''
    return `${servings}${item.amount} g`
  }
  if (item.serving) return `${item.amount} ${item.serving}`
  if (item.type === 'recipe_portion') return `${item.amount} servings`
  return quantity || `${item.amount} g`
}

function buildNutritionAnalysisPrompt(
  nutritionData: any,
  supportedScores: ScoreKey[],
  timezone: string,
  persona: string = 'Supportive',
  language: string = 'English',
  athlete?: AthleteIdentity,
  /** What the athlete can't eat, and whether the day has too little. */
  limits = ''
): string {
  const formatMetric = (value: any, decimals = 1) => {
    return value !== undefined && value !== null ? Number(value).toFixed(decimals) : 'N/A'
  }

  const formatMacro = (field: 'protein' | 'carbs' | 'fat') => {
    const value = knownIntake(nutritionData, field)
    return value === null ? 'Not tracked' : `${formatMetric(value, 0)}g`
  }

  const dateStr = formatDateUTC(nutritionData.date, 'yyyy-MM-dd')

  let prompt = `You are an expert nutrition coach analyzing a day's food intake.
Your persona is: **${persona}**. Adapt your tone and feedback style accordingly.
Preferred Language: ${language} (CRITICAL: ALL analysis, summaries, and text responses MUST be written in this language)

## Athlete
${formatAthleteIdentity(athlete)}
${limits}
## Nutrition Summary for ${dateStr}

### Daily Totals
- **Calories**: ${nutritionData.calories || 'Not tracked'}${nutritionData.calories_goal ? ` / ${nutritionData.calories_goal} kcal goal` : ''}
- **Protein**: ${formatMacro('protein')}${nutritionData.protein_goal ? ` / ${formatMetric(nutritionData.protein_goal, 0)}g goal` : ''}
- **Carbohydrates**: ${formatMacro('carbs')}${nutritionData.carbs_goal ? ` / ${formatMetric(nutritionData.carbs_goal, 0)}g goal` : ''}
- **Fat**: ${formatMacro('fat')}${nutritionData.fat_goal ? ` / ${formatMetric(nutritionData.fat_goal, 0)}g goal` : ''}
`

  if (nutritionData.fiber) {
    prompt += `- **Fiber**: ${formatMetric(nutritionData.fiber, 0)}g (target: 25-30g for optimal health)\n`
  }

  if (nutritionData.sugar) {
    prompt += `- **Sugar**: ${formatMetric(nutritionData.sugar, 0)}g (recommended: <50g daily)\n`
  }

  if (nutritionData.water_ml) {
    const goal = nutritionData.water_goal_ml
    prompt += `- **Water**: ${formatMetric(nutritionData.water_ml / 1000, 1)}L${goal ? ` / ${formatMetric(goal / 1000, 1)}L goal of this day` : ''}\n`
  }

  // Meal breakdown
  prompt += '\n### Meal Breakdown\n'

  let mealCount = 0
  let totalItems = 0

  for (const meal of MEALS) {
    const mealItems = mealItemsOf(nutritionData, meal)
    if (mealItems.length > 0) {
      mealCount++
      totalItems += mealItems.length

      prompt += `\n**${meal.charAt(0).toUpperCase() + meal.slice(1)}** (${mealItems.length} items):\n`

      // Calculate meal totals from items
      let mealCalories = 0
      let mealProtein = 0
      let mealCarbs = 0
      let mealFat = 0

      // List items with their macros
      mealItems.forEach((item: any, index: number) => {
        const itemName = item.name || item.product_name || 'Unknown item'
        const itemAmount = describePortion(item)

        prompt += `  ${index + 1}. ${itemName}`
        if (itemAmount) prompt += ` (${itemAmount})`
        if (item.product_brand) prompt += ` - ${item.product_brand}`
        const at = parseDateTimeInTimezone(
          item.logged_at || item.date,
          timezone,
          nutritionData.date
        )
        if (at) prompt += ` at ${formatUserTime(at, timezone)}`
        prompt += '\n'

        // Aggregate macros
        if (item.calories) mealCalories += item.calories
        if (item.protein) mealProtein += item.protein
        if (item.carbs) mealCarbs += item.carbs
        if (item.fat) mealFat += item.fat
      })

      // Show meal totals
      prompt += `  **Meal Totals**: ${Math.round(mealCalories)} kcal`
      if (mealProtein > 0) prompt += `, ${formatMetric(mealProtein, 0)}g protein`
      if (mealCarbs > 0) prompt += `, ${formatMetric(mealCarbs, 0)}g carbs`
      if (mealFat > 0) prompt += `, ${formatMetric(mealFat, 0)}g fat`
      prompt += '\n'
    }
  }

  if (mealCount === 0) {
    prompt += supportedScores.includes('overall')
      ? 'No meal data logged. Only daily totals are available.\n'
      : 'No meal data logged. What the athlete ate is unknown; it does not mean that they ate nothing.\n'
  } else {
    // A category, the snacks above all, can hold food from several times of the day
    prompt += `\n**Total Logged**: ${totalItems} food items in ${mealCount} of the ${MEALS.length} meal categories. These are categories, not a count of how often the athlete ate: tell that from the times of the items, where they have one.\n`
  }

  if (nutritionData.workouts?.length) {
    prompt += `\n### Training on This Day\n${nutritionData.workouts
      .map(
        (w: any) =>
          `- ${w.title} (${w.type || 'Workout'}, ${Math.round((w.durationSec || 0) / 60)} min, ${formatStressScore(w) ?? 'load not measured'})`
      )
      .join('\n')}\n`
  }

  if (nutritionData.notes) prompt += `\n### Athlete's Notes\n${nutritionData.notes}\n`

  const unsupported = SCORE_KEYS.filter((key) => !supportedScores.includes(key)).map(scoreName)
  if (unsupported.length > 0) {
    prompt += `\n### Not Assessable\nThe log of this day has no basis for: ${unsupported.join(', ')}. Write no section, score or judgement about these, whatever the request below lists.\n`
  }

  prompt += `
${NUTRITION_SAFETY_RULES}
## Analysis Request

You are a **${persona}** nutrition coach analyzing this day's food intake. Use a friendly, conversational tone matching your persona.

IMPORTANT: First assess **data completeness**. Consider:
- Are all main meals (breakfast, lunch, dinner) logged?
- Does the total calorie count suggest a full day was tracked?
- Are there suspicious gaps or unusually low totals?
- Is this likely a complete log or partial tracking?

Provide structured analysis with these sections:

1. **Data Completeness Assessment**:
   - Status: complete/mostly_complete/partial/incomplete
   - Confidence: 0.0-1.0 (how confident are you this represents a full day?)
   - Missing meals: List any likely missing meals
   - Reasoning: 2-3 sentences explaining your assessment

2. **Executive Summary**: Write 2-3 friendly, encouraging sentences highlighting the most important findings. Be honest but supportive.

3. **Macro Balance** (Protein/Carbs/Fat ratios):
   - Assign status: excellent/good/moderate/needs_improvement/poor
   - Provide 3-5 separate, concise bullet points (each as a separate array item)
   - Each point should be 1-2 sentences maximum
   - Assess if macros are appropriate for an athlete

4. **Calorie Adherence** (if goals are set):
   - Assign status: excellent/good/moderate/needs_improvement/poor
   - Provide 3-5 separate, concise bullet points
   - Assess if intake matches goals and training demands

5. **Nutrition Quality**:
   - Assign status: excellent/good/moderate/needs_improvement/poor
   - Provide 3-5 separate, concise bullet points
   - Assess variety, whole foods vs processed, micronutrients, timing

6. **Hydration** (if water data available):
   - Assign status: excellent/good/moderate/needs_improvement/poor
   - Provide 2-3 bullet points about hydration adequacy

7. **Recommendations**: Provide 2-4 specific, actionable recommendations with:
   - Clear, friendly title
   - Supportive, encouraging description (2-3 sentences)
   - Priority level (high/medium/low)

8. **Strengths & Areas for Improvement**:
   - List 2-4 key strengths (short phrases or single sentences)
   - List 2-4 areas for improvement (short phrases, framed positively)

9. **Nutrition Quality Scores** (1-10 scale for tracking progress over time):
${supportedScores.map((key) => `   - **${scoreName(key)}**: ${SCORES[key]}`).join('\n') || '   - None for this day'}
   
   Scoring Guidelines:
   - 9-10: Exceptional nutrition practices, elite-level adherence
   - 7-8: Strong nutrition, well-balanced with minor areas to improve
   - 5-6: Adequate nutrition but room for improvement
   - 3-4: Needs work, several nutritional gaps or issues
   - 1-2: Poor nutrition quality, significant issues to address
   
   IMPORTANT for scoring:
   - If data is incomplete, adjust scores accordingly and note this in the analysis
   - Consider training demands when evaluating adequacy
   - Be realistic - scores should track actual quality over time

IMPORTANT:
- Each analysis_point must be a separate, concise item in the array
- Use a friendly, supportive coaching tone throughout
- Be specific with numbers but keep language conversational
- Focus on encouragement and actionable advice
- Always consider data completeness when making assessments
- If data seems incomplete, acknowledge this and adjust recommendations accordingly`

  return prompt
}

// Convert structured analysis to markdown for fallback/export
function convertStructuredToMarkdown(analysis: any): string {
  let markdown = `# ${analysis.title}\n\n`

  if (analysis.date) {
    markdown += `Date: ${analysis.date}\n\n`
  }

  // Data Completeness
  if (analysis.data_completeness) {
    const dc = analysis.data_completeness
    markdown += `## Data Completeness: ${dc.status}\n`
    markdown += `Confidence: ${Math.round(dc.confidence * 100)}%\n`
    if (dc.missing_meals && dc.missing_meals.length > 0) {
      markdown += `Potentially missing: ${dc.missing_meals.join(', ')}\n`
    }
    markdown += `\n${dc.reasoningText}\n\n`
  }

  markdown += `## Executive Summary\n${analysis.executive_summary}\n\n`

  // Sections
  if (analysis.sections) {
    for (const section of analysis.sections) {
      markdown += `## ${section.title}\n`
      markdown += `**Status**: ${section.status_label || section.status}\n`
      if (section.analysis_points && section.analysis_points.length > 0) {
        for (const point of section.analysis_points) {
          markdown += `- ${point}\n`
        }
      }
      markdown += '\n'
    }
  }

  // Recommendations
  if (analysis.recommendations && analysis.recommendations.length > 0) {
    markdown += `## Recommendations\n`
    for (const rec of analysis.recommendations) {
      markdown += `### ${rec.title}\n`
      markdown += `${rec.description}\n\n`
    }
  }

  // Strengths & Areas for Improvement
  if (analysis.strengths || analysis.areas_for_improvement) {
    markdown += `## Strengths & Areas for Improvement\n`

    if (analysis.strengths && analysis.strengths.length > 0) {
      markdown += `### Strengths\n`
      for (const strength of analysis.strengths) {
        markdown += `- ${strength}\n`
      }
      markdown += '\n'
    }

    if (analysis.areas_for_improvement && analysis.areas_for_improvement.length > 0) {
      markdown += `### Areas for Improvement\n`
      for (const area of analysis.areas_for_improvement) {
        markdown += `- ${area}\n`
      }
    }
  }

  return markdown
}
