import './init'
import { withPlanOfLeg } from '../server/utils/plan-leg'
import { AbortTaskRunError, logger, task } from '@trigger.dev/sdk/v3'
import { prisma } from '../server/utils/db'
import { calendarDaysBetween } from '../shared/event-dates'
import {
  formatFitness,
  formatHealthEvents,
  loadRecoveryState
} from '../server/utils/plans/recovery-need'
import {
  formatWellnessEventsForPrompt,
  getWellnessEventOverlaysForUser,
  type WellnessEventOverlay
} from '../server/utils/services/wellnessEventService'
import { attachStreamToWorkout } from '../server/utils/repositories/workoutStreamRepository'
import { workoutRepository } from '../server/utils/repositories/workoutRepository'
import { sportSettingsRepository } from '../server/utils/repositories/sportSettingsRepository'
import { userAnalysisQueue } from './queues'
import {
  getUserTimezone,
  formatUserDate,
  calculateAge,
  getUserLocalDate
} from '../server/utils/date'
import { getUserAiSettings } from '../server/utils/ai-user-settings'
import { checkQuota } from '../server/utils/quotas/engine'
import { publishWorkoutSummaryToIntervals } from '../server/utils/services/workout-summary-publish'
import { queueWorkoutInsightEmail } from '../server/utils/workout-insight-email'
import { announceWorkoutAnalysis } from '../server/utils/workout-analysis-notification'
import { thresholdDetectionService } from '../server/utils/services/thresholdDetectionService'
import { pbDetectionService } from '../server/utils/services/pbDetectionService'
import { isWorkoutEligibleForAutomaticInsights } from '../server/utils/automatic-workout-insights'
import { buildWorkoutAnalysisFactsV2 } from '../server/utils/workout-analysis-facts'
import {
  buildWorkoutAnalysisData,
  buildWorkoutAnalysisPrompt,
  clampAnalysisScore
} from '../server/utils/services/workout-analysis-prompt'
import { generateWorkoutAnalysis } from '../server/utils/services/workout-analysis-generation'
import { saveWorkoutAnalysis } from '../server/utils/workout-analysis-result'
import { BACKGROUND_AI_RETRY, isRetryAttempt } from '../server/utils/task-retry'
import { allowsAutomaticAi } from '../server/utils/ai-consent'
import {
  getClaimableAnalysisStatuses,
  getFailedAttemptStatus,
  getOwnedAnalysisStatuses,
  getStartableAnalysisStatuses,
  SUPERSEDED_RUN_RESULT,
  workoutExists
} from '../server/utils/analysis-run'
import { bodyMetricResolver } from '../server/utils/services/bodyMetricResolver'

// The payload/prompt builders live in the shared module so this task and the
// Redis-worker service (server/utils/services/workoutAnalysisService.ts) cannot
// drift apart again (CW-392); the response schema, the StructuredAnalysis type and
// the score clamp joined them there in CW-403. Re-exported here for backwards
// compatibility with existing importers of this module -- safe because trigger/ is
// not Nitro auto-import scanned (server/utils is, which is why the service side
// imports without re-exporting).
export {
  analysisSchema,
  buildAnalysisFactsPromptBlock,
  buildAnalysisGuardrailInstructions,
  buildWorkoutAnalysisData,
  buildWorkoutAnalysisPrompt,
  clampAnalysisScore,
  getAnalysisSectionsGuidance,
  getWorkoutTypeGuidance,
  normalizeRunningCadence
} from '../server/utils/services/workout-analysis-prompt'
export type { StructuredAnalysis } from '../server/utils/services/workout-analysis-prompt'

/** An analysis can be shared, so it only gets that the athlete was ill or hurt, and when. */
const withoutDetails = (events: WellnessEventOverlay[]) =>
  events
    .filter(({ kind, isHarmless }) => !isHarmless && (kind === 'sick' || kind === 'injured'))
    .map((event) => ({
      ...event,
      label: event.kind === 'sick' ? 'Ill' : 'Injury or pain',
      description: null
    }))

/** For so many days, the advice of an analysis is about training that is still to come. */
const CURRENT_STATE_DAYS = 14

export const analyzeWorkoutTask = task({
  id: 'analyze-workout',
  retry: BACKGROUND_AI_RETRY,
  maxDuration: 300, // 5 minutes for AI processing
  queue: userAnalysisQueue,
  run: async (payload: { workoutId: string; source?: 'AUTOMATIC' | 'MANUAL' }, context) => {
    const { workoutId, source = 'MANUAL' } = payload

    logger.log('Starting workout analysis', { workoutId, source })

    let claimed = false
    try {
      // A queued run is claimed before the workout is read: an edit from here on marks the row
      // OUTDATED, and no later write of this run replaces that.
      claimed = await workoutRepository.updateAnalysis(
        workoutId,
        isRetryAttempt(context)
          ? getStartableAnalysisStatuses(context)
          : getClaimableAnalysisStatuses(source),
        { aiAnalysisStatus: 'PROCESSING' }
      )
      // Only a later attempt of the same job may continue what is PROCESSING. Another queued job
      // finds the workout claimed or done, and stops before it costs a call to the model.
      if (!claimed) {
        if (!isRetryAttempt(context) && !(await workoutExists(workoutId))) {
          throw new AbortTaskRunError('Workout not found')
        }
        logger.log('Workout analysis was taken over by a newer run', { workoutId })
        return SUPERSEDED_RUN_RESULT
      }

      const readAt = new Date()
      const workoutRecord = await prisma.workout.findUnique({
        where: { id: workoutId },
        include: {
          exercises: {
            include: {
              exercise: true,
              sets: {
                orderBy: {
                  order: 'asc'
                }
              }
            },
            orderBy: {
              order: 'asc'
            }
          },
          plannedWorkout: true
        }
      })

      if (!workoutRecord) {
        throw new AbortTaskRunError('Workout not found')
      }

      const { workout: withPlan } = await withPlanOfLeg(workoutRecord, { explained: true })
      const workout = await attachStreamToWorkout(withPlan)

      const timezone = await getUserTimezone(workout.userId)
      const today = getUserLocalDate(timezone)
      const todayLocalDate = formatUserDate(new Date(), timezone, 'yyyy-MM-dd')
      const workoutLocalDate = formatUserDate(workout.date, timezone, 'yyyy-MM-dd')

      // Fetch the athlete and their recent symptoms
      const workoutDay = new Date(workoutLocalDate)
      const [user, recentJourneyEvents, healthEvents] = await Promise.all([
        prisma.user.findUnique({
          where: { id: workout.userId },
          select: {
            dob: true,
            ftp: true,
            lthr: true,
            maxHr: true,
            sex: true,
            weight: true,
            weightUnits: true,
            height: true,
            heightUnits: true,
            language: true,
            temperatureUnits: true,
            distanceUnits: true,
            aiAutoAnalyzeWorkouts: true,
            aiConsentGranted: true
          }
        }),
        prisma.athleteJourneyEvent.findMany({
          where: {
            userId: workout.userId,
            timestamp: {
              gte: new Date(workout.date.getTime() - 14 * 24 * 60 * 60 * 1000),
              lte: new Date(workout.date.getTime() + 24 * 60 * 60 * 1000)
            }
          },
          orderBy: { timestamp: 'desc' },
          take: 5,
          select: {
            timestamp: true,
            eventType: true,
            category: true,
            severity: true,
            description: true
          }
        }),
        getWellnessEventOverlaysForUser(workout.userId, {
          startDate: new Date(workoutDay.getTime() - 7 * 24 * 60 * 60 * 1000),
          endDate: workoutDay
        })
      ])
      if (user)
        user.weight = (await bodyMetricResolver.resolveEffectiveWeight(workout.userId)).value

      // A copy that deduplication has hidden gets no analysis of its own
      if (source === 'AUTOMATIC' && workout.isDuplicate) {
        await workoutRepository.updateAnalysis(workoutId, ['PROCESSING'], {
          aiAnalysisStatus: 'NOT_STARTED'
        })
        return { success: true, skipped: true, reason: 'DUPLICATE' }
      }

      // 1. Skip only if workout is on a future local calendar day.
      // Be forgiving with time components to avoid timezone false positives.
      if (workoutLocalDate > todayLocalDate) {
        logger.log('Skipping workout analysis for future date', {
          workoutId,
          date: workout.date,
          today,
          workoutLocalDate,
          todayLocalDate,
          timezone
        })
        await workoutRepository.updateAnalysis(workoutId, ['PROCESSING'], {
          aiAnalysisStatus: 'NOT_STARTED'
        })
        return { success: true, skipped: true, reason: 'FUTURE_DATE' }
      }

      // Logic Check: If AUTOMATIC, ensure aiAutoAnalyzeWorkouts is enabled
      if (source === 'AUTOMATIC' && !(user?.aiAutoAnalyzeWorkouts && allowsAutomaticAi(user))) {
        logger.log('EXIT: Auto-analyze workouts disabled for user.')
        await prisma.workout.updateMany({
          where: {
            id: workoutId,
            aiAnalysisStatus: 'PROCESSING'
          },
          data: { aiAnalysisStatus: 'NOT_STARTED' }
        })
        return { success: true, skipped: true, reason: 'AUTO_ANALYZE_DISABLED' }
      }

      if (source === 'AUTOMATIC' && !isWorkoutEligibleForAutomaticInsights(workout.type)) {
        logger.log('Skipping automatic workout analysis for unsupported type', {
          workoutId,
          type: workout.type
        })
        await workoutRepository.updateAnalysis(workoutId, ['PROCESSING'], {
          aiAnalysisStatus: 'SKIPPED_UNSUPPORTED_TYPE'
        })
        return { success: true, skipped: true, reason: 'UNSUPPORTED_TYPE' }
      }

      // 2. Check for data presence (duration, distance, watts, HR, or exercises)
      const hasData =
        (workout.durationSec || 0) > 0 ||
        (workout.distanceMeters || 0) > 0 ||
        (workout.averageWatts || 0) > 0 ||
        (workout.averageHr || 0) > 0 ||
        (Array.isArray(workout.streams?.watts) && workout.streams.watts.length > 0) ||
        (Array.isArray(workout.streams?.heartrate) && workout.streams.heartrate.length > 0) ||
        (workout.exercises && workout.exercises.length > 0)

      if (!hasData) {
        logger.log('Skipping workout analysis for empty session', {
          workoutId,
          date: workout.date
        })
        await workoutRepository.updateAnalysis(workoutId, ['PROCESSING'], {
          aiAnalysisStatus: 'SKIPPED_EMPTY'
        })
        return { success: true, skipped: true, reason: 'EMPTY_SESSION' }
      }

      // Check Quota
      try {
        await checkQuota(
          workout.userId,
          source === 'AUTOMATIC' ? 'automatic_workout_analysis' : 'workout_analysis'
        )
      } catch (quotaError: any) {
        if (quotaError.statusCode === 429) {
          logger.warn('Workout analysis quota exceeded', { userId: workout.userId, workoutId })
          await workoutRepository.updateAnalysis(workoutId, ['PROCESSING'], {
            aiAnalysisStatus: 'QUOTA_EXCEEDED'
          })
          return { success: false, reason: 'QUOTA_EXCEEDED' }
        }
        throw quotaError
      }

      logger.log('Workout data fetched', {
        workoutId,
        date: workout.date,
        plannedWorkoutId: workout.plannedWorkoutId
      })

      const aiSettings = await getUserAiSettings(workout.userId)
      const userAge = calculateAge(user?.dob, timezone)

      // Fetch Sport Specific Settings
      const sportSettings = await sportSettingsRepository.getForActivityType(
        workout.userId,
        workout.type || ''
      )

      logger.log('Using AI settings', {
        model: aiSettings.aiModelPreference,
        persona: aiSettings.aiPersona
      })

      // Build comprehensive workout data for analysis.
      //
      // The plan and the athlete's sport settings are passed in so the payload
      // segments the session with the SAME references the v2 facts below use --
      // the arbitration between provider laps and engine detection depends on
      // them, and a zeroed-refs payload can pick a different set of reps than
      // the facts block (CW-391, CW-384).
      const workoutData = buildWorkoutAnalysisData(workout, {
        plannedWorkout: workout.plannedWorkout,
        sportSettings,
        athlete: user
      })
      const analysisFactsV2 = buildWorkoutAnalysisFactsV2({
        workout,
        sportSettings,
        plannedWorkout: workout.plannedWorkout,
        userProfile: {
          ftp: user?.ftp,
          lthr: user?.lthr,
          maxHr: user?.maxHr,
          weight: user?.weight || null,
          weightUnits: user?.weightUnits || null,
          language: user?.language || null
        }
      })

      // The advice is read today: what came after the workout counts for it, unless it is long past.
      let currentState = ''
      if (calendarDaysBetween(workoutLocalDate, todayLocalDate) <= CURRENT_STATE_DAYS) {
        // The analysis can do without it.
        const state = await loadRecoveryState(workout.userId, { timezone, firstDay: today }).catch(
          (error) => logger.warn('No current state for the workout analysis', { workoutId, error })
        )
        if (state) {
          const events = formatHealthEvents(withoutDetails(state.events), timezone)
          currentState = `${formatFitness(state.fitness)}\n${events}`.trim()
        }
      }

      // Generate the prompt
      const prompt = buildWorkoutAnalysisPrompt(
        workoutData,
        timezone,
        aiSettings.aiPersona,
        sportSettings,
        {
          name: aiSettings.name,
          nickname: aiSettings.nickname,
          age: userAge,
          sex: user?.sex || null,
          weight: user?.weight || null,
          weightUnits: user?.weightUnits || null,
          height: user?.height || null,
          heightUnits: user?.heightUnits || null,
          language: user?.language || null,
          temperatureUnits: user?.temperatureUnits || null,
          distanceUnits: user?.distanceUnits || null
        },
        aiSettings.aiContext,
        workout.plannedWorkout,
        analysisFactsV2,
        {
          currentState,
          symptoms: recentJourneyEvents,
          healthEvents: formatWellnessEventsForPrompt(
            withoutDetails(healthEvents),
            timezone,
            'ILLNESS, INJURY AND OTHER EVENTS (the workout day and the 7 days before)'
          )
        }
      )

      logger.log(`Generating structured analysis with Gemini (${aiSettings.aiModelPreference})`)

      // Generate structured JSON analysis
      const structuredAnalysis = await generateWorkoutAnalysis({
        prompt,
        model: aiSettings.aiModelPreference,
        userId: workout.userId,
        workoutId: workout.id,
        facts: analysisFactsV2,
        isAutomatic: source === 'AUTOMATIC'
      })

      // Also generate markdown for fallback/export
      const markdownAnalysis = convertStructuredToMarkdown(structuredAnalysis)

      logger.log('Analysis generated successfully', {
        sections: structuredAnalysis.sections?.length || 0,
        recommendations: structuredAnalysis.recommendations?.length || 0
      })

      // Clamp 1-10 (and normalize 0-100 style values) so DB check constraints hold.
      // Save both formats to the database, including scores and explanations
      const saved = await saveWorkoutAnalysis(
        workout,
        readAt,
        {
          aiAnalysis: markdownAnalysis,
          aiAnalysisJson: structuredAnalysis as any,
          // Store scores for easy querying and tracking
          overallScore: clampAnalysisScore(structuredAnalysis.scores?.overall),
          technicalScore: clampAnalysisScore(structuredAnalysis.scores?.technical),
          effortScore: clampAnalysisScore(structuredAnalysis.scores?.effort),
          pacingScore: clampAnalysisScore(structuredAnalysis.scores?.pacing),
          executionScore: clampAnalysisScore(structuredAnalysis.scores?.execution),
          // Store explanations for user guidance
          overallQualityExplanation: structuredAnalysis.scores?.overall_explanation,
          technicalExecutionExplanation: structuredAnalysis.scores?.technical_explanation,
          effortManagementExplanation: structuredAnalysis.scores?.effort_explanation,
          pacingStrategyExplanation: structuredAnalysis.scores?.pacing_explanation,
          executionConsistencyExplanation: structuredAnalysis.scores?.execution_explanation
        },
        source,
        workoutRecord.plannedWorkout
      )
      if (!saved) {
        if (source === 'AUTOMATIC') {
          // Hidden while the model answered: leave nothing waiting on it
          await workoutRepository.updateAnalysis(
            workoutId,
            ['PROCESSING'],
            { aiAnalysisStatus: 'NOT_STARTED' },
            { isDuplicate: true }
          )
        }
        logger.log('Workout analysis was taken over by a newer run', { workoutId })
        return SUPERSEDED_RUN_RESULT
      }

      logger.log('Analysis saved to database')

      // NEW: Detect threshold increases
      try {
        await thresholdDetectionService.detectThresholdIncreases(workoutId)
      } catch (thresholdError) {
        logger.warn('Threshold detection failed', { workoutId, error: thresholdError })
      }

      // NEW: Detect Personal Bests
      try {
        await pbDetectionService.detectPBs(workoutId)
      } catch (pbError) {
        logger.warn('PB detection failed', { workoutId, error: pbError })
      }

      if (saved === 'OUTDATED') {
        logger.log('The workout changed during its analysis', { workoutId })
        // Not announced as a new analysis, here or on the open page
        return { success: true, skipped: true, reason: 'OUTDATED', workoutId, outdated: true }
      }

      if (source === 'AUTOMATIC') await announceWorkoutAnalysis(workout)

      try {
        const publishResult = await publishWorkoutSummaryToIntervals(workoutId, workout.userId)
        if (publishResult.published) {
          logger.log('Published AI summary to Intervals.icu notes', { workoutId })
        } else {
          logger.log('Skipped auto-publishing AI summary', {
            workoutId,
            reason: publishResult.reason
          })
        }
      } catch (publishError) {
        logger.warn('Auto-publish to Intervals.icu notes failed', {
          workoutId,
          error: publishError
        })
      }

      // Trigger enriched workout insight email after AI analysis. The athlete's email preferences
      // are checked there.
      if (source === 'AUTOMATIC') {
        logger.log('Triggering enriched workout insight email')
        try {
          const planAdherence = await prisma.planAdherence.findUnique({
            where: { workoutId },
            select: { overallScore: true, summary: true, analysisStatus: true }
          })

          const recommendationHighlights = (structuredAnalysis.recommendations || [])
            .slice(0, 3)
            .map((rec) => {
              if (rec.title && rec.description) return `${rec.title}: ${rec.description}`
              return rec.title || rec.description
            })
            .filter((value): value is string => Boolean(value))

          const adherenceSummary =
            planAdherence?.analysisStatus === 'COMPLETED'
              ? planAdherence.summary || undefined
              : undefined
          const adherenceScore =
            planAdherence?.analysisStatus === 'COMPLETED'
              ? planAdherence.overallScore || undefined
              : undefined

          const emailResult = await queueWorkoutInsightEmail({
            workoutId,
            triggerType: 'on-analysis-ready',
            overallScore: structuredAnalysis.scores?.overall,
            analysisSummary: structuredAnalysis.executive_summary,
            recommendationHighlights,
            adherenceSummary,
            adherenceScore
          })
          logger.log('Workout insight email decision (analysis-ready)', {
            workoutId,
            emailResult
          })
        } catch (emailError) {
          logger.warn('Failed to trigger workout analysis email', { workoutId, error: emailError })
        }
      }

      return {
        success: true,
        workoutId,
        analysisLength: markdownAnalysis.length,
        sectionsCount: structuredAnalysis.sections?.length || 0
      }
    } catch (error) {
      logger.error('Error generating workout analysis', { error })

      await workoutRepository.updateAnalysis(
        workoutId,
        getOwnedAnalysisStatuses(context, claimed),
        {
          aiAnalysisStatus: getFailedAttemptStatus(error, context)
        }
      )

      throw error
    }
  }
})

// Convert structured analysis to markdown for fallback/export
export function convertStructuredToMarkdown(analysis: any): string {
  let markdown = `# ${analysis.title}\n\n`

  if (analysis.date) {
    markdown += `Date: ${analysis.date}\n\n`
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

  // Strengths & Weaknesses
  if (analysis.strengths || analysis.weaknesses) {
    markdown += `## Strengths & Weaknesses\n`

    if (analysis.strengths && analysis.strengths.length > 0) {
      markdown += `### Strengths\n`
      for (const strength of analysis.strengths) {
        markdown += `- ${strength}\n`
      }
      markdown += '\n'
    }

    if (analysis.weaknesses && analysis.weaknesses.length > 0) {
      markdown += `### Weaknesses\n`
      for (const weakness of analysis.weaknesses) {
        markdown += `- ${weakness}\n`
      }
    }
  }

  return markdown
}
