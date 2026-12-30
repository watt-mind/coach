import { describeIntakeLevel } from '../server/utils/nutrition/intake-level'
import { NUTRITION_SAFETY_RULES } from '../server/utils/coach-safety'
import { loadDietaryRestrictions } from '../server/utils/nutrition/dietary-restrictions'
import { knownIntake, LOGGED_FOOD_WHERE } from '../shared/nutrition-intake'
import { formatAthleteIdentity } from '../server/utils/athlete-identity'
import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { generateStructuredAnalysis } from '../server/utils/gemini'
import { prisma } from '../server/utils/db'
import { nutritionRepository } from '../server/utils/repositories/nutritionRepository'
import { userReportsQueue } from './queues'
import {
  getUserTimezone,
  getStartOfLocalDateUTC,
  formatUserDate,
  formatDateUTC,
  getStartOfDaysAgoUTC,
  getUserLocalDate
} from '../server/utils/date'
import { formatPromptWeight } from '../server/utils/ai-prompt-format'
import { withRecordFigures } from '../server/utils/report-records'
import { BACKGROUND_AI_RETRY } from '../server/utils/task-retry'
import {
  assertReportHasContent,
  failReportAttempt,
  startReportAttempt,
  SUPERSEDED_RUN_RESULT
} from '../server/utils/analysis-run'
import { bodyMetricResolver } from '../server/utils/services/bodyMetricResolver'

// Analysis schema for nutrition reports
const nutritionAnalysisSchema = {
  type: 'object',
  properties: {
    type: {
      type: 'string',
      description: 'Type of analysis: nutrition_analysis',
      enum: ['nutrition_analysis']
    },
    title: {
      type: 'string',
      description: 'Title of the analysis'
    },
    date: {
      type: 'string',
      description: 'Date or date range of the analysis'
    },
    executive_summary: {
      type: 'string',
      description: '2-3 sentence high-level summary of nutritional patterns and key findings'
    },
    sections: {
      type: 'array',
      description: 'Nutrition analysis sections with status and points',
      items: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description:
              'Section title (e.g., Caloric Balance, Macronutrient Distribution, Weekly Patterns)'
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
            description:
              'Detailed analysis points for this section. Each point should be 1-2 sentences maximum as a separate array item.',
            items: {
              type: 'string'
            }
          }
        },
        required: ['title', 'status', 'status_label', 'analysis_points']
      }
    },
    recommendations: {
      type: 'array',
      description: 'Actionable nutrition recommendations',
      items: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Recommendation title'
          },
          priority: {
            type: 'string',
            description: 'Priority level',
            enum: ['high', 'medium', 'low']
          },
          description: {
            type: 'string',
            description: 'Detailed recommendation'
          }
        },
        required: ['title', 'priority', 'description']
      }
    },
    nutrition_summary: {
      type: 'object',
      description: 'Key nutrition metrics across the period',
      properties: {
        avg_calories: { type: 'number' },
        avg_protein: { type: 'number' },
        avg_carbs: { type: 'number' },
        avg_fat: { type: 'number' },
        avg_fiber: { type: 'number' },
        calories_vs_goal_pct: { type: 'number' },
        protein_vs_goal_pct: { type: 'number' },
        consistency_score: { type: 'number' }
      }
    }
  },
  required: ['type', 'title', 'executive_summary', 'sections']
}

function buildNutritionSummary(nutritionDays: any[], timezone: string) {
  return nutritionDays
    .map((day, idx) => {
      const dayNum = nutritionDays.length - idx
      const dateStr = formatDateUTC(day.date, 'EEE, MMM d')

      return `Day ${dayNum} (${dateStr}):
- Calories: ${day.calories || 'N/A'}${day.caloriesGoal ? ` / ${day.caloriesGoal} goal` : ''} (${day.caloriesGoal && day.calories ? Math.round((day.calories / day.caloriesGoal) * 100) + '%' : 'N/A'})
- Protein: ${knownIntake(day, 'protein') ?? 'N/A'}g${day.proteinGoal ? ` / ${day.proteinGoal}g goal` : ''} (${day.proteinGoal && knownIntake(day, 'protein') !== null ? Math.round((day.protein / day.proteinGoal) * 100) + '%' : 'N/A'})
- Carbs: ${knownIntake(day, 'carbs') ?? 'N/A'}g${day.carbsGoal ? ` / ${day.carbsGoal}g goal` : ''}
- Fat: ${knownIntake(day, 'fat') ?? 'N/A'}g${day.fatGoal ? ` / ${day.fatGoal}g goal` : ''}
- Fiber: ${day.fiber || 'N/A'}g
- Water: ${day.waterMl ? `${day.waterMl}ml` : 'Not tracked'}`
    })
    .join('\n\n')
}

export function buildAnalysisPrompt(
  nutritionDays: any[],
  user: any,
  timezone: string,
  restrictions = ''
) {
  const dateRange =
    nutritionDays.length > 0
      ? `${formatDateUTC(nutritionDays[nutritionDays.length - 1].date)} - ${formatDateUTC(nutritionDays[0].date)}`
      : 'Unknown'

  return `You are a friendly, supportive nutrition coach analyzing your athlete's weekly dietary intake.
Preferred Language: ${user?.language || 'English'} (ALL analysis and text responses MUST be in this language)

USER PROFILE:
${formatAthleteIdentity(user)}
- FTP: ${user?.ftp || 'Unknown'} watts
- Weight: ${formatPromptWeight(user?.weight, user?.weightUnits)}
- Cycling athlete - endurance training focus
${restrictions}
WEEKLY NUTRITION DATA (Last ${nutritionDays.length} Days):
${buildNutritionSummary(nutritionDays, timezone)}
${describeIntakeLevel(nutritionDays, user?.weight, getUserLocalDate(timezone))}${NUTRITION_SAFETY_RULES}
ANALYSIS FOCUS:
1. **Weekly Caloric Balance**: Overall energy intake trends across the week - consistency and adequacy
2. **Macronutrient Distribution**: Is the protein/carbs/fat balance appropriate and consistent for an endurance athlete?
3. **Protein Consistency**: Daily protein intake patterns - meeting recovery needs consistently?
4. **Carbohydrate Patterns**: Fueling patterns throughout the week - matching training demands?
5. **Weekly Trends**: Day-to-day variability, weekend vs weekday patterns, areas of consistency or inconsistency
6. **Hydration Habits**: Water intake patterns across the week
7. **Goal Achievement**: How well are nutrition goals being met over the week?

IMPORTANT FORMATTING RULES:
- Keep each analysis_point to 1-2 sentences maximum as a separate array item
- Do NOT combine multiple insights into one paragraph block
- Each point should be concise and specific
- Use a friendly, supportive coaching tone
- Be encouraging while providing honest feedback
- Reference specific numbers, trends, and patterns from the data
- Highlight both consistent positive habits and areas for improvement

OUTPUT: Generate a structured JSON analysis with:
- Type: "nutrition_analysis"
- Title describing the analysis period
- Executive summary (2-3 sentences with key nutritional insights from the week)
- Sections analyzing different aspects (5-7 sections covering weekly patterns)
- Specific, actionable recommendations (3-5 items)
- Nutrition summary with weekly aggregate data and consistency metrics

Be specific with numbers and weekly trends. Highlight patterns, consistency, and opportunities for improvement.`
}

function convertStructuredToMarkdown(analysis: any): string {
  let markdown = `# ${analysis.title}\n\n`
  markdown += `**Period**: ${analysis.date}\n\n`
  markdown += `## Quick Take\n\n${analysis.executive_summary}\n\n`

  if (analysis.sections && analysis.sections.length > 0) {
    markdown += `## Detailed Analysis\n\n`
    for (const section of analysis.sections) {
      markdown += `### ${section.title}\n\n`
      markdown += `**Status**: ${section.status_label}\n\n`
      if (section.analysis_points && section.analysis_points.length > 0) {
        for (const point of section.analysis_points) {
          markdown += `- ${point}\n`
        }
        markdown += '\n'
      }
    }
  }

  if (analysis.recommendations && analysis.recommendations.length > 0) {
    markdown += `## Recommendations\n\n`
    for (const rec of analysis.recommendations) {
      markdown += `### ${rec.title} (${rec.priority} priority)\n\n`
      markdown += `${rec.description}\n\n`
    }
  }

  if (analysis.nutrition_summary) {
    markdown += `## Nutrition Summary\n\n`
    const metrics = analysis.nutrition_summary
    if (metrics.avg_calories)
      markdown += `- **Average Calories**: ${Math.round(metrics.avg_calories)}\n`
    if (metrics.avg_protein)
      markdown += `- **Average Protein**: ${metrics.avg_protein.toFixed(1)}g\n`
    if (metrics.avg_carbs) markdown += `- **Average Carbs**: ${metrics.avg_carbs.toFixed(1)}g\n`
    if (metrics.avg_fat) markdown += `- **Average Fat**: ${metrics.avg_fat.toFixed(1)}g\n`
    if (metrics.avg_fiber) markdown += `- **Average Fiber**: ${metrics.avg_fiber.toFixed(1)}g\n`
    if (metrics.calories_vs_goal_pct)
      markdown += `- **Calories vs Goal**: ${metrics.calories_vs_goal_pct.toFixed(0)}%\n`
    if (metrics.protein_vs_goal_pct)
      markdown += `- **Protein vs Goal**: ${metrics.protein_vs_goal_pct.toFixed(0)}%\n`
    if (metrics.consistency_score)
      markdown += `- **Consistency Score**: ${metrics.consistency_score.toFixed(0)}%\n`
  }

  return markdown
}

export const analyzeLast7NutritionTask = task({
  id: 'analyze-last-7-nutrition',
  retry: BACKGROUND_AI_RETRY,
  maxDuration: 300, // 5 minutes for AI processing
  queue: userReportsQueue,
  run: async (
    /** `timezone`: the one the athlete had at the request. Older jobs have none. */
    payload: { userId: string; reportId: string; timezone?: string },
    context
  ) => {
    const { userId, reportId } = payload

    logger.log('Starting Last 7 Days Nutrition analysis', { userId, reportId })

    const timezone = payload.timezone ?? (await getUserTimezone(userId))

    // Update report status to PROCESSING
    const attempt = await startReportAttempt(reportId, context)
    if (!attempt) return SUPERSEDED_RUN_RESULT

    try {
      // The days up to the request, also when the job starts after midnight
      const report = await prisma.report.findUnique({
        where: { id: reportId },
        select: { dateRangeEnd: true }
      })
      const requestedAt = report?.dateRangeEnd ?? new Date()
      const startDate = getStartOfDaysAgoUTC(timezone, 6, requestedAt)

      // Fetch nutrition data
      // Planning rows of future days and days without intake must not take up the limit
      const nutritionDays = await nutritionRepository.getForUser(userId, {
        startDate: getUserLocalDate(timezone, startDate),
        endDate: getUserLocalDate(timezone, requestedAt),
        where: LOGGED_FOOD_WHERE,
        limit: 7,
        orderBy: { date: 'desc' }
      })

      if (nutritionDays.length === 0) {
        logger.warn('No nutrition data found for analysis', { userId, startDate })

        await prisma.report.update({
          where: attempt.where,
          data: { status: 'FAILED' }
        })

        return {
          success: false,
          reason: 'No nutrition data found for the last 7 days'
        }
      }

      logger.log('Nutrition data fetched', {
        count: nutritionDays.length,
        dates: nutritionDays.map((n) => n.date)
      })

      // Fetch user profile for context
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          ftp: true,
          weight: true,
          weightUnits: true,
          maxHr: true,
          language: true,
          name: true,
          nickname: true
        }
      })

      if (user) user.weight = (await bodyMetricResolver.resolveEffectiveWeight(userId)).value

      // Build the analysis prompt
      const prompt = buildAnalysisPrompt(
        nutritionDays,
        user,
        timezone,
        await loadDietaryRestrictions(userId)
      )

      logger.log('Generating structured nutrition analysis with Gemini')

      // Generate structured JSON analysis
      const structuredAnalysis = (await generateStructuredAnalysis(
        prompt,
        nutritionAnalysisSchema,
        'flash',
        {
          userId,
          operation: 'unified_report_generation',
          entityType: 'Report',
          onUsageLogged: attempt.onUsageLogged,
          entityId: reportId
        }
      )) as any
      assertReportHasContent(structuredAnalysis, nutritionAnalysisSchema)

      // Also generate markdown for fallback/export
      const markdownAnalysis = convertStructuredToMarkdown(structuredAnalysis)

      logger.log('Nutrition analysis generated successfully', {
        sections: structuredAnalysis.sections?.length || 0,
        recommendations: structuredAnalysis.recommendations?.length || 0
      })

      // Calculate date range from nutrition data
      // Shown in the athlete's timezone, so each calendar day starts where theirs does.
      const dateRangeStart = getStartOfLocalDateUTC(
        timezone,
        formatDateUTC(nutritionDays[nutritionDays.length - 1]!.date)
      )
      const dateRangeEnd = getStartOfLocalDateUTC(timezone, formatDateUTC(nutritionDays[0]!.date))

      // Save both formats to the database and link nutrition entries
      await prisma.$transaction(async (tx) => {
        // Update the report
        await tx.report.update({
          where: attempt.where,
          data: {
            status: 'COMPLETED',
            markdown: markdownAnalysis,
            analysisJson: withRecordFigures(structuredAnalysis, {
              nutrition: nutritionDays
            }) as any,
            modelVersion: 'gemini-2.0-flash-thinking-exp-1219',
            dateRangeStart,
            dateRangeEnd
          }
        })

        // Link the nutrition entries to the report
        await (tx as any).reportNutrition.createMany({
          data: nutritionDays.map((nutrition) => ({
            reportId,
            nutritionId: nutrition.id
          }))
        })
      })

      logger.log('Report saved to database with nutrition links', {
        nutritionLinked: nutritionDays.length
      })

      return {
        success: true,
        reportId,
        userId,
        nutritionDaysAnalyzed: nutritionDays.length,
        analysisLength: markdownAnalysis.length,
        sectionsCount: structuredAnalysis.sections?.length || 0
      }
    } catch (error) {
      if (!(await failReportAttempt(reportId, error, context, attempt)))
        return SUPERSEDED_RUN_RESULT
      logger.error('Error generating Last 7 Days Nutrition analysis', { error })

      throw error
    }
  }
})
