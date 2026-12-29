import { withPlanOfLeg } from '../plan-leg'
import { AbortTaskRunError } from '@trigger.dev/sdk/v3'
import { prisma } from '../db'
import { attachStreamToWorkout } from '../repositories/workoutStreamRepository'
import { workoutRepository } from '../repositories/workoutRepository'
import { sportSettingsRepository } from '../repositories/sportSettingsRepository'
import { getUserTimezone, formatUserDate, calculateAge, getUserLocalDate } from '../date'
import { getUserAiSettings } from '../ai-user-settings'
import { checkQuota } from '../quotas/engine'
import { publishWorkoutSummaryToIntervals } from './workout-summary-publish'
import { queueWorkoutInsightEmail } from '../workout-insight-email'
import { announceWorkoutAnalysis } from '../workout-analysis-notification'
import { thresholdDetectionService } from './thresholdDetectionService'
import { pbDetectionService } from './pbDetectionService'
import { isWorkoutEligibleForAutomaticInsights } from '../automatic-workout-insights'
import { buildWorkoutAnalysisFactsV2 } from '../workout-analysis-facts'
import {
  buildWorkoutAnalysisData,
  buildWorkoutAnalysisPrompt,
  clampAnalysisScore
} from './workout-analysis-prompt'
import { generateWorkoutAnalysis } from './workout-analysis-generation'
import { saveWorkoutAnalysis } from '../workout-analysis-result'
import { registerTaskHandler } from '../task-registry'
import { allowsAutomaticAi } from '../ai-consent'
import { isRetryAttempt, type TaskAttemptContext } from '../task-retry'
import {
  getClaimableAnalysisStatuses,
  getFailedAttemptStatus,
  getOwnedAnalysisStatuses,
  getStartableAnalysisStatuses,
  SUPERSEDED_RUN_RESULT,
  workoutExists
} from '../analysis-run'
import { bodyMetricResolver } from './bodyMetricResolver'

// NOTE: the payload/prompt builders now live in ./workout-analysis-prompt so this
// service and the Trigger.dev task (trigger/analyze-workout.ts) cannot drift apart
// again (CW-392). The response schema, the StructuredAnalysis type and the score
// clamp moved there too (CW-403) -- the two schema copies had drifted onto different
// score scales and different section-status enums, and this file was handing Gemini
// an enum the UI colour mappers do not understand.
//
// None of them are re-exported from here: everything under server/utils is Nitro
// auto-imported, and re-exporting would register the same symbol twice and trigger
// "Duplicated imports" warnings. Import them from
// server/utils/services/workout-analysis-prompt instead.

const logger = console

export function convertWorkoutAnalysisToMarkdown(analysis: any): string {
  let markdown = `# ${analysis.title}\n\n`

  if (analysis.date) {
    markdown += `Date: ${analysis.date}\n\n`
  }

  if (analysis.executive_summary) {
    markdown += `## Executive Summary\n${analysis.executive_summary}\n\n`
  }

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

  if (analysis.recommendations && analysis.recommendations.length > 0) {
    markdown += `## Recommendations\n`
    for (const rec of analysis.recommendations) {
      markdown += `### ${rec.title}\n`
      markdown += `${rec.description}\n\n`
    }
  }

  return markdown
}

export async function runWorkoutAnalysis(
  payload: {
    workoutId: string
    source?: 'AUTOMATIC' | 'MANUAL'
  },
  context?: TaskAttemptContext
) {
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
              orderBy: { order: 'asc' }
            }
          },
          orderBy: { order: 'asc' }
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

    const [user, recentJourneyEvents] = await Promise.all([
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
      })
    ])
    if (user) user.weight = (await bodyMetricResolver.resolveEffectiveWeight(workout.userId)).value

    // A copy that deduplication has hidden gets no analysis of its own
    if (source === 'AUTOMATIC' && workout.isDuplicate) {
      await workoutRepository.updateAnalysis(workoutId, ['PROCESSING'], {
        aiAnalysisStatus: 'NOT_STARTED'
      })
      return { success: true, skipped: true, reason: 'DUPLICATE' }
    }

    if (workoutLocalDate > todayLocalDate) {
      await workoutRepository.updateAnalysis(workoutId, ['PROCESSING'], {
        aiAnalysisStatus: 'NOT_STARTED'
      })
      return { success: true, skipped: true, reason: 'FUTURE_DATE' }
    }

    if (source === 'AUTOMATIC' && !(user?.aiAutoAnalyzeWorkouts && allowsAutomaticAi(user))) {
      await workoutRepository.updateAnalysis(workoutId, ['PROCESSING'], {
        aiAnalysisStatus: 'NOT_STARTED'
      })
      return { success: true, skipped: true, reason: 'AUTO_ANALYZE_DISABLED' }
    }

    if (source === 'AUTOMATIC' && !isWorkoutEligibleForAutomaticInsights(workout.type)) {
      await workoutRepository.updateAnalysis(workoutId, ['PROCESSING'], {
        aiAnalysisStatus: 'SKIPPED_UNSUPPORTED_TYPE'
      })
      return { success: true, skipped: true, reason: 'UNSUPPORTED_TYPE' }
    }

    const hasData =
      (workout.durationSec || 0) > 0 ||
      (workout.distanceMeters || 0) > 0 ||
      (workout.averageWatts || 0) > 0 ||
      (workout.averageHr || 0) > 0 ||
      (Array.isArray(workout.streams?.watts) && workout.streams.watts.length > 0) ||
      (Array.isArray(workout.streams?.heartrate) && workout.streams.heartrate.length > 0) ||
      (workout.exercises && workout.exercises.length > 0)

    if (!hasData) {
      await workoutRepository.updateAnalysis(workoutId, ['PROCESSING'], {
        aiAnalysisStatus: 'SKIPPED_EMPTY'
      })
      return { success: true, skipped: true, reason: 'EMPTY_SESSION' }
    }

    try {
      await checkQuota(
        workout.userId,
        source === 'AUTOMATIC' ? 'automatic_workout_analysis' : 'workout_analysis'
      )
    } catch (quotaError: any) {
      if (quotaError.statusCode === 429) {
        await workoutRepository.updateAnalysis(workoutId, ['PROCESSING'], {
          aiAnalysisStatus: 'QUOTA_EXCEEDED'
        })
        return { success: false, reason: 'QUOTA_EXCEEDED' }
      }
      throw quotaError
    }

    const aiSettings = await getUserAiSettings(workout.userId)
    const userAge = calculateAge(user?.dob, timezone)

    const sportSettings = await sportSettingsRepository.getForActivityType(
      workout.userId,
      workout.type || ''
    )

    // Plan + sport settings so the payload's interval segmentation is arbitrated
    // against the same athlete references as the v2 facts below (CW-391).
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
        symptoms: recentJourneyEvents
      }
    )

    const structuredAnalysis = await generateWorkoutAnalysis({
      prompt,
      model: aiSettings.aiModelPreference,
      userId: workout.userId,
      workoutId: workout.id,
      facts: analysisFactsV2,
      isAutomatic: source === 'AUTOMATIC'
    })

    const markdownAnalysis = convertWorkoutAnalysisToMarkdown(structuredAnalysis)

    const saved = await saveWorkoutAnalysis(
      workout,
      readAt,
      {
        aiAnalysis: markdownAnalysis,
        aiAnalysisJson: structuredAnalysis as any,
        overallScore: clampAnalysisScore(structuredAnalysis.scores?.overall),
        technicalScore: clampAnalysisScore(structuredAnalysis.scores?.technical),
        effortScore: clampAnalysisScore(structuredAnalysis.scores?.effort),
        pacingScore: clampAnalysisScore(structuredAnalysis.scores?.pacing),
        executionScore: clampAnalysisScore(structuredAnalysis.scores?.execution),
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

    try {
      await thresholdDetectionService.detectThresholdIncreases(workoutId)
    } catch {
      // ignore error
    }

    try {
      await pbDetectionService.detectPBs(workoutId)
    } catch {
      // ignore error
    }

    if (saved === 'OUTDATED') {
      logger.log('The workout changed during its analysis', { workoutId })
      // Not announced as a new analysis, here or on the open page
      return { success: true, skipped: true, reason: 'OUTDATED', workoutId, outdated: true }
    }

    if (source === 'AUTOMATIC') await announceWorkoutAnalysis(workout)

    try {
      await publishWorkoutSummaryToIntervals(workoutId, workout.userId)
    } catch {
      // ignore publishing error
    }

    // The athlete's email preferences are checked there
    if (source === 'AUTOMATIC') {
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

        await queueWorkoutInsightEmail({
          workoutId,
          triggerType: 'on-analysis-ready',
          overallScore: structuredAnalysis.scores?.overall,
          analysisSummary: structuredAnalysis.executive_summary,
          recommendationHighlights,
          adherenceSummary,
          adherenceScore
        })
      } catch {
        // ignore email queuing error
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
    await workoutRepository.updateAnalysis(workoutId, getOwnedAnalysisStatuses(context, claimed), {
      aiAnalysisStatus: getFailedAttemptStatus(error, context)
    })
    throw error
  }
}

// Automatically register task handler for Redis worker execution
registerTaskHandler('analyze-workout', runWorkoutAnalysis)
