import { formatAthleteIdentity } from '../server/utils/athlete-identity'
import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { generateStructuredAnalysis, buildWorkoutSummary } from '../server/utils/gemini'
import { prisma } from '../server/utils/db'
import { workoutRepository } from '../server/utils/repositories/workoutRepository'
import { attachZoneTimesToWorkouts } from '../server/utils/repositories/workoutStreamRepository'
import { sportSettingsRepository } from '../server/utils/repositories/sportSettingsRepository'
import { userReportsQueue } from './queues'
import {
  getUserTimezone,
  formatUserDate,
  getStartOfDaysAgoUTC,
  calculateAge
} from '../server/utils/date'
import {
  formatPromptWeight,
  formatPromptHeight,
  formatPromptDistance
} from '../server/utils/ai-prompt-format'
import { buildReportAnalysisSchema } from '../server/utils/services/report-analysis-schema'
import { BACKGROUND_AI_RETRY } from '../server/utils/task-retry'
import {
  assertReportHasContent,
  failReportAttempt,
  startReportAttempt,
  SUPERSEDED_RUN_RESULT
} from '../server/utils/analysis-run'
import { bodyMetricResolver } from '../server/utils/services/bodyMetricResolver'

/**
 * Analysis schema for structured JSON output.
 *
 * Built from the shared report builder so the section-status vocabulary comes
 * from `ANALYSIS_SECTION_STATUSES` rather than from a literal that can drift
 * from the prompt below (CW-425).
 *
 * No `scores` block: this is a three-workout comparison, and `buildAnalysisPrompt`
 * never asks the model for performance scores. Declaring them would make Gemini
 * invent numbers the prompt gives it no basis for and that nothing renders.
 */
export const lastThreeWorkoutsAnalysisSchema = buildReportAnalysisSchema({
  sectionTitleDescription: 'Section title (e.g., Training Progression, Recovery Patterns)',
  forbidParagraphBlocks: true,
  metricsSummaryDescription: 'Key metrics across the workouts'
})

function buildAnalysisPrompt(workouts: any[], user: any, timezone: string, sportSettings?: any) {
  const dateRange =
    workouts.length > 0
      ? `${formatUserDate(workouts[workouts.length - 1].date, timezone)} - ${formatUserDate(workouts[0].date, timezone)}`
      : 'Unknown'

  const userAge = calculateAge(user?.dob, timezone)

  let prompt = `You are a friendly, supportive cycling coach analyzing your athlete's recent training progression.

USER PROFILE:
${formatAthleteIdentity(user)}
- Age: ${userAge || 'Unknown'}
- Sex: ${user?.sex || 'Unknown'}
- FTP: ${user?.ftp || 'Unknown'} watts
- Weight: ${formatPromptWeight(user?.weight, user?.weightUnits)}
- Max HR: ${user?.maxHr || 'Unknown'} bpm
- Preferred Language: ${user?.language || 'English'} (ALL analysis and text responses MUST be in this language)
- W/kg: ${user?.ftp && user?.weight ? (user.ftp / user.weight).toFixed(2) : 'Unknown'}
`

  if (sportSettings) {
    if (sportSettings.hrZones && Array.isArray(sportSettings.hrZones)) {
      prompt += '\nHeart Rate Zones:\n'
      sportSettings.hrZones.forEach((z: any) => {
        prompt += `- ${z.name}: ${z.min}-${z.max} bpm\n`
      })
    }
    if (sportSettings.powerZones && Array.isArray(sportSettings.powerZones)) {
      prompt += '\nPower Zones:\n'
      sportSettings.powerZones.forEach((z: any) => {
        prompt += `- ${z.name}: ${z.min}-${z.max} W\n`
      })
    }
  }

  prompt += `
RECENT WORKOUTS (Last 3 Cycling Sessions):
${buildWorkoutSummary(workouts, timezone, user?.distanceUnits, user?.temperatureUnits)}

ANALYSIS FOCUS:
1. **Training Progression**: Are they building fitness effectively? Getting stronger or showing fatigue?
2. **Power Consistency**: How does power output compare across workouts? Improving or declining?
3. **Recovery Patterns**: What does RPE, feel, and HR tell us about recovery between sessions?
4. **Intensity Distribution**: Are they balancing hard efforts with recovery appropriately?
5. **Performance Trends**: Any positive adaptations or warning signs of overreaching?

IMPORTANT FORMATTING RULES:
- Keep each analysis_point to 1-2 sentences maximum as a separate array item
- Do NOT combine multiple insights into one paragraph block
- Each point should be concise and specific
- Use a friendly, conversational coaching tone
- Be encouraging and supportive while providing honest feedback

OUTPUT: Generate a structured JSON analysis with:
- Type: "comparison"
- Title describing the analysis period
- Executive summary (2-3 sentences with key insights)
- Sections analyzing different aspects (4-6 sections)
- Specific, actionable recommendations (3-5 items)
- Metrics summary with aggregate data

Be specific with numbers and trends. Highlight both strengths and areas for improvement.`

  return prompt
}

export function convertStructuredToMarkdown(analysis: any, distanceUnits?: string | null): string {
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

  if (analysis.metrics_summary) {
    markdown += `## Metrics Summary\n\n`
    const metrics = analysis.metrics_summary
    if (metrics.total_duration_minutes)
      markdown += `- **Total Duration**: ${Math.round(metrics.total_duration_minutes)} minutes\n`
    if (metrics.total_tss) markdown += `- **Total TSS**: ${Math.round(metrics.total_tss)}\n`
    if (metrics.avg_power) markdown += `- **Average Power**: ${Math.round(metrics.avg_power)}W\n`
    if (metrics.avg_heart_rate)
      markdown += `- **Average HR**: ${Math.round(metrics.avg_heart_rate)} bpm\n`
    if (metrics.total_distance_km)
      markdown += `- **Total Distance**: ${formatPromptDistance(metrics.total_distance_km * 1000, distanceUnits)}\n`
  }

  return markdown
}

export const analyzeLast3WorkoutsTask = task({
  id: 'analyze-last-3-workouts',
  retry: BACKGROUND_AI_RETRY,
  maxDuration: 300, // 5 minutes for AI processing
  queue: userReportsQueue,
  run: async (payload: { userId: string; reportId: string }, context) => {
    const { userId, reportId } = payload

    logger.log('Starting Last 3 Workouts analysis', { userId, reportId })

    // Update report status to PROCESSING
    if (!(await startReportAttempt(reportId, context))) return SUPERSEDED_RUN_RESULT

    try {
      const timezone = await getUserTimezone(userId)
      // Fetch last 3 cycling workouts
      // TODO: Repository needs support for 'type' filtering or dynamic where
      // We will use the repo getForUser and filter in memory if volume is low, OR extend repo.
      // But repo getForUser doesn't support 'in' array for type.
      // I'll stick to prisma call here as it's specific analysis query or add a method to repo.
      // Actually, let's use the repo and filter in memory since we are fetching recent workouts.
      // But we use 'take: 3' which implies we need the *last 3 cycling workouts*, not just last 3 workouts.
      // So fetching general last 10-20 and filtering might work if the user trains frequently.
      // A better approach is to add a specialized method or keep using prisma for complex queries.
      // However, to follow the pattern strictly, I should use the repo.
      // I'll add a 'getRecentCyclingWorkouts' method to repo or just use prisma here as an exception?
      // No, the rule is "No Direct Prisma Calls".
      // I will use getForUser and filter, assuming 20 recent workouts cover 3 cycling ones.

      const recentWorkouts = await workoutRepository.getForUser(userId, {
        limit: 20,
        orderBy: { date: 'desc' },
        includeDuplicates: false,
        include: {
          plannedWorkout: true
        }
      })

      const workouts = await attachZoneTimesToWorkouts(
        recentWorkouts
          .filter(
            (w) => ['Ride', 'VirtualRide', 'Cycling'].includes(w.type || '') && w.durationSec > 0
          )
          .slice(0, 3)
      )

      if (workouts.length === 0) {
        logger.warn('No cycling workouts found for analysis', { userId })

        await prisma.report.update({
          where: { id: reportId },
          data: { status: 'FAILED' }
        })

        return {
          success: false,
          reason: 'No cycling workouts found in recent history'
        }
      }

      logger.log('Workouts fetched', {
        count: workouts.length,
        ids: workouts.map((w) => w.id)
      })

      // Fetch user profile for context
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          ftp: true,
          weight: true,
          weightUnits: true,
          maxHr: true,
          dob: true,
          sex: true,
          language: true,
          name: true,
          nickname: true,
          distanceUnits: true,
          temperatureUnits: true
        }
      })

      if (user) user.weight = (await bodyMetricResolver.resolveEffectiveWeight(userId)).value

      // Fetch Sport Specific Settings (Cycling)
      const sportSettings = await sportSettingsRepository.getForActivityType(userId, 'Ride')

      // Build the analysis prompt
      const prompt = buildAnalysisPrompt(workouts, user, timezone, sportSettings)

      logger.log('Generating structured analysis with Gemini 3.0 Flash')

      // Generate structured JSON analysis
      const structuredAnalysis = await generateStructuredAnalysis<{
        sections?: unknown[]
        recommendations?: unknown[]
      }>(prompt, lastThreeWorkoutsAnalysisSchema, 'flash', {
        userId,
        operation: 'last_3_workouts_analysis',
        entityType: 'Report',
        entityId: reportId
      })
      assertReportHasContent(structuredAnalysis, lastThreeWorkoutsAnalysisSchema)

      // Also generate markdown for fallback/export
      const markdownAnalysis = convertStructuredToMarkdown(structuredAnalysis, user?.distanceUnits)

      logger.log('Analysis generated successfully', {
        sections: structuredAnalysis.sections?.length || 0,
        recommendations: structuredAnalysis.recommendations?.length || 0
      })

      // Calculate date range from workouts
      const dateRangeStart = new Date(workouts[workouts.length - 1]!.date)
      const dateRangeEnd = new Date(workouts[0]!.date)

      // Save both formats to the database and link workouts
      await prisma.$transaction(async (tx) => {
        // Update the report
        await tx.report.update({
          where: { id: reportId },
          data: {
            status: 'COMPLETED',
            markdown: markdownAnalysis,
            analysisJson: structuredAnalysis as any,
            modelVersion: 'gemini-2.0-flash-exp',
            dateRangeStart,
            dateRangeEnd
          }
        })

        // Link the workouts to the report
        await tx.reportWorkout.createMany({
          data: workouts.map((workout) => ({
            reportId,
            workoutId: workout.id
          }))
        })
      })

      logger.log('Report saved to database with workout links', {
        workoutsLinked: workouts.length
      })

      return {
        success: true,
        reportId,
        userId,
        workoutsAnalyzed: workouts.length,
        analysisLength: markdownAnalysis.length,
        sectionsCount: structuredAnalysis.sections?.length || 0
      }
    } catch (error) {
      logger.error('Error generating Last 3 Workouts analysis', { error })

      await failReportAttempt(reportId, error, context)

      throw error
    }
  }
})
