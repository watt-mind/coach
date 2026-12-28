import { toSleepHours } from '../shared/sleep-quality'
import { formatAthleteIdentity } from '../server/utils/athlete-identity'
import { formatStressScore, getStressScore, getStressScoreUnit } from '../shared/training-load'
import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { generateStructuredAnalysis } from '../server/utils/gemini'
import { describeGoalRaces, goalRaces } from '../server/utils/event-schedule'
import { prisma } from '../server/utils/db'
import { workoutRepository } from '../server/utils/repositories/workoutRepository'
import { wellnessRepository } from '../server/utils/repositories/wellnessRepository'
import { userReportsQueue } from './queues'
import {
  generateTrainingContext,
  formatTrainingContextForPrompt
} from '../server/utils/training-metrics'
import {
  getUserLocalDate,
  getUserTimezone,
  getStartOfDaysAgoUTC,
  getEndOfDayUTC,
  formatUserDate,
  formatDateUTC,
  daysUntilStoredDay
} from '../server/utils/date'
import { getUserAiSettings } from '../server/utils/ai-user-settings'
import { filterGoalsForContext } from '../server/utils/goal-context'
import { sortGoalsByPriority } from '../server/utils/goal-priority'
import {
  emailNewRecommendation,
  getDecisionLabel
} from '../server/utils/daily-recommendation-email'
import { getCurrentFitnessSummary } from '../server/utils/training-stress'
import { evaluateFitbitRecoveryAlert, hasFitbitHrv } from '../server/utils/wellness'
import { allowsAutomaticAi } from '../server/utils/ai-consent'
import { formatPromptHeight, formatPromptWeight } from '../server/utils/ai-prompt-format'
import { bodyMetricResolver } from '../server/utils/services/bodyMetricResolver'

const suggestionSchema = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['proceed', 'modify', 'rest', 'reduce_intensity'],
      description: 'The recommended action'
    },
    reason: {
      type: 'string',
      description: 'Explanation for the recommendation'
    },
    confidence: {
      type: 'number',
      description: 'Confidence level from 0 to 1'
    },
    modification: {
      type: 'string',
      description: 'Specific workout modification if applicable'
    }
  },
  required: ['action', 'reason', 'confidence']
}

export function buildDailyCoachUserInfo(
  user: {
    ftp?: number | null
    weight?: number | null
    weightUnits?: string | null
    height?: number | null
    heightUnits?: string | null
    maxHr?: number | null
  } | null
) {
  return `
USER INFO:
- FTP: ${user?.ftp || 'Unknown'} watts
- Weight: ${formatPromptWeight(user?.weight, user?.weightUnits)}
- Height: ${formatPromptHeight(user?.height, user?.heightUnits)}
- Max HR: ${user?.maxHr || 'Unknown'} bpm
`
}

/** The load of all sessions of a day. TRIMP and TSS are not added to each other. */
function formatDayLoad(workouts: Parameters<typeof formatStressScore>[0][]): string {
  if (workouts.length === 0) return '0 TSS'
  const known = workouts.filter((w) => formatStressScore(w) !== null)
  const totals = (['TSS', 'TRIMP'] as const).flatMap((unit) => {
    const ofUnit = known.filter((w) => getStressScoreUnit(w) === unit)
    if (ofUnit.length === 0) return []
    return [`${Math.round(ofUnit.reduce((sum, w) => sum + getStressScore(w), 0))} ${unit}`]
  })
  const unknown = workouts.length - known.length
  if (unknown > 0) totals.push(`an unknown load from ${unknown} session(s)`)
  return totals.join(' plus ')
}

export const dailyCoachTask = task({
  id: 'daily-coach',
  queue: userReportsQueue,
  maxDuration: 300,
  run: async (payload: { userId: string; source?: 'AUTOMATIC' | 'MANUAL' }) => {
    const { userId, source = 'MANUAL' } = payload

    logger.log('Starting daily coach analysis', { userId, source })

    const timezone = await getUserTimezone(userId)
    const todayDateOnly = getUserLocalDate(timezone)
    const yesterdayStart = getStartOfDaysAgoUTC(timezone, 1)
    const yesterdayEnd = getEndOfDayUTC(timezone, yesterdayStart)
    const todayStart = getStartOfDaysAgoUTC(timezone, 0)
    const todayEnd = getEndOfDayUTC(timezone, todayStart)

    // Fetch data including email preferences
    const [
      yesterdayWorkouts,
      todayMetric,
      recentWellness,
      currentFitness,
      user,
      athleteProfile,
      rawActiveGoals,
      emailPrefs
    ] = await Promise.all([
      workoutRepository.getForUser(userId, {
        startDate: yesterdayStart,
        endDate: yesterdayEnd,
        orderBy: { date: 'asc' },
        includeDuplicates: false
      }),
      wellnessRepository.getByDate(userId, todayDateOnly),
      wellnessRepository.getForUser(userId, {
        // Stored by calendar day: the 14 days before today
        startDate: new Date(todayDateOnly.getTime() - 14 * 86400000),
        endDate: todayDateOnly,
        select: {
          date: true,
          hrv: true,
          lastSource: true,
          history: true
        },
        orderBy: { date: 'desc' }
      }),
      getCurrentFitnessSummary(userId, undefined, {
        adjustForTodayUncompletedPlannedTSS: true,
        timezone
      }),
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          ftp: true,
          weight: true,
          weightUnits: true,
          height: true,
          heightUnits: true,
          maxHr: true,
          language: true,
          aiAutoAnalyzeReadiness: true,
          aiConsentGranted: true
        }
      }),

      // Latest athlete profile
      prisma.report.findFirst({
        where: {
          userId,
          type: 'ATHLETE_PROFILE',
          status: 'COMPLETED'
        },
        orderBy: { createdAt: 'desc' },
        select: { analysisJson: true, createdAt: true }
      }),

      // Active goals
      prisma.goal.findMany({
        where: {
          userId,
          status: 'ACTIVE'
        },
        orderBy: { createdAt: 'asc' },
        select: {
          title: true,
          type: true,
          description: true,
          targetDate: true,
          eventDate: true,
          priority: true,
          events: goalRaces(userId)
        }
      }),

      // Email Preferences
      prisma.emailPreference.findUnique({
        where: { userId_channel: { userId, channel: 'EMAIL' } }
      })
    ])
    if (user) user.weight = (await bodyMetricResolver.resolveEffectiveWeight(userId)).value
    const activeGoals = filterGoalsForContext(
      sortGoalsByPriority(rawActiveGoals),
      timezone,
      todayDateOnly
    )
    const priorHrvValues = recentWellness
      .filter((metric) => metric.date.getTime() < todayDateOnly.getTime() && hasFitbitHrv(metric))
      .map((metric) => metric.hrv)

    const fitbitRecoveryAlert = evaluateFitbitRecoveryAlert({
      lastSource: todayMetric?.lastSource,
      history: todayMetric?.history,
      rawJson: todayMetric?.rawJson,
      hrv: todayMetric?.hrv,
      sleepHours: toSleepHours(todayMetric?.sleepHours, todayMetric?.sleepSecs),
      sleepQuality: todayMetric?.sleepQuality,
      sleepScore: todayMetric?.sleepScore,
      atl: currentFitness?.atl,
      recentHrvValues: priorHrvValues
    })

    logger.log('Data fetched', {
      yesterdayWorkoutsCount: yesterdayWorkouts.length,
      hasTodayMetric: !!todayMetric,
      hasAthleteProfile: !!athleteProfile,
      activeGoals: activeGoals.length,
      fitbitRecoveryAlert
    })

    // Logic Check: If AUTOMATIC, ensure aiAutoAnalyzeReadiness is enabled
    if (source === 'AUTOMATIC' && !(user?.aiAutoAnalyzeReadiness && allowsAutomaticAi(user))) {
      logger.log('EXIT: Auto-analyze readiness disabled for user.')
      return { success: true, skipped: true, reason: 'AUTO_ANALYZE_DISABLED' }
    }

    // Generate comprehensive training context (Last 30 Days)
    const thirtyDaysAgo = getStartOfDaysAgoUTC(timezone, 29)
    const trainingContext = await generateTrainingContext(userId, thirtyDaysAgo, todayEnd, {
      includeZones: false, // Skip expensive zone calculation for daily check
      period: 'Last 30 Days',
      timezone, // Pass timezone for correct day alignment in metrics
      adjustForTodayUncompletedPlannedTSS: true
    })
    const formattedContext = formatTrainingContextForPrompt(trainingContext)

    // Build athlete profile context
    let athleteContext: string
    if (athleteProfile?.analysisJson) {
      const profile = athleteProfile.analysisJson as any
      athleteContext = `
ATHLETE PROFILE (Generated ${formatUserDate(athleteProfile.createdAt, timezone)}):
${profile.executive_summary ? `Summary: ${profile.executive_summary}` : ''}

Current Fitness: ${profile.current_fitness?.status_label || 'Unknown'}
Recovery Profile: ${profile.recovery_profile?.recovery_pattern || 'Unknown'}
Recent Performance: ${profile.recent_performance?.trend || 'Unknown'}
Current Focus: ${profile.planning_context?.current_focus || 'General training'}
`
    } else {
      athleteContext = buildDailyCoachUserInfo(user)
    }

    // Add goals context
    if (activeGoals.length > 0) {
      athleteContext += `
      
CURRENT GOALS:
${activeGoals
  .map((g) => {
    const daysToTarget = g.targetDate ? daysUntilStoredDay(new Date(g.targetDate), timezone) : null
    const daysToEvent = g.eventDate ? daysUntilStoredDay(new Date(g.eventDate), timezone) : null

    let goalLine = `- [${g.priority}] ${g.title} (${g.type})`
    if (g.description) goalLine += ` - ${g.description}`
    if (daysToTarget !== null) goalLine += ` | ${daysToTarget} days to target`
    if (daysToEvent !== null) goalLine += ` | Event in ${daysToEvent} days`
    goalLine += describeGoalRaces(g, ' | ', timezone)

    return goalLine
  })
  .join('\n')}
`
    }

    const aiSettings = await getUserAiSettings(userId)
    logger.log('Using AI settings', {
      model: aiSettings.aiModelPreference,
      persona: aiSettings.aiPersona
    })

    // Build prompt with comprehensive context
    const prompt = `You are a **${aiSettings.aiPersona}** cycling coach providing daily workout guidance.
Adapt your tone and style to match your persona.
Preferred Language: ${user?.language || 'English'} (ALL analysis and text responses MUST be in this language)

ATHLETE IDENTITY:
${formatAthleteIdentity(aiSettings)}

${athleteContext}

${aiSettings.aiContext ? `USER PROVIDED CONTEXT / ABOUT ME / SPECIAL INSTRUCTIONS:\n${aiSettings.aiContext}\n` : ''}

${formattedContext}

YESTERDAY'S TRAINING:
${
  yesterdayWorkouts.length > 0
    ? yesterdayWorkouts
        .map(
          (w) =>
            `- ${w.title} - ${formatStressScore(w) ?? 'TSS: N/A'}, Duration: ${Math.round(w.durationSec / 60)} min, Avg Power: ${w.averageWatts || 'N/A'}W`
        )
        .join('\n')
    : 'Rest day or no data'
}

TODAY'S RECOVERY:
${
  todayMetric
    ? `- Recovery Score: ${todayMetric.recoveryScore ?? 'Unknown'}${todayMetric.recoveryScore !== null ? '%' : ''}
- HRV (rMSSD): ${todayMetric.hrv ?? 'Unknown'} ms
- HRV (SDNN): ${todayMetric.hrvSdnn ?? 'Unknown'} ms
- Resting HR: ${todayMetric.restingHr ?? 'Unknown'} bpm
- Sleep: ${toSleepHours(todayMetric.sleepHours, todayMetric.sleepSecs)?.toFixed(1) ?? 'Unknown'} hours (Score: ${todayMetric.sleepScore ?? 'Unknown'}%)
${todayMetric.spO2 ? `- SpO2: ${todayMetric.spO2}%` : ''}`
    : 'No recovery data available'
}

FITBIT RECOVERY ALERT CHECK:
- ${fitbitRecoveryAlert.summary}

DECISION LOGIC:
Use Training Stress Balance (TSB/Form) as primary indicator:
- TSB > 25: Detraining risk - need more training stimulus
- TSB 5 to 25: Peak form - good for race/event day (after weeks without training it is detraining)
- TSB -10 to 5: Maintenance - steady training
- TSB -25 to -10: Building fitness - optimal training zone
- TSB -40 to -25: High fatigue - reduce intensity
- TSB < -40: Overreaching - rest required

Also consider:
- Recovery Score < 33% (or Poor proxy metrics): Recommend rest or very easy activity
- Recovery 33-50%: Reduce intensity significantly
- Recovery 50-67%: Proceed with caution, modify as needed
- Recovery 67-80%: Proceed as planned
- Recovery > 80%: Good day for high intensity
- Yesterday's training load was ${formatDayLoad(yesterdayWorkouts)}
- Multiple high-load days increase fatigue risk
- Low HRV combined with high HR indicates stress
- Poor sleep (<7h) reduces training capacity
- If Fitbit recovery alert is triggered, prefer 'rest' or 'reduce_intensity' unless user explicitly overrides with strong justification
${activeGoals.length > 0 ? `- Consider how today's recommendation impacts progress toward active goals` : ''}

CRITICAL: Base your recommendation on the comprehensive training load data above, especially TSB (Form), not just today's recovery metrics. If Recovery Score is "Unknown", rely on TSB, HRV trend, and Sleep.

Provide a structured recommendation for today's training${activeGoals.length > 0 ? ", considering the athlete's current goals and training load" : ''}.

CRITICAL INSTRUCTIONS:
1. PRIORITIZE the "Training Load & Form" metrics provided in the training context above for any fitness assessment.
2. IGNORE any conflicting TSB/CTL values found in the "ATHLETE PROFILE" section if they differ from the fresh metrics, as the profile may contain stale summaries.
3. Base your recommendation on the current TSB and recovery metrics.
4. Maintain your **${aiSettings.aiPersona}** persona throughout.`

    logger.log(`Generating suggestion with Gemini (${aiSettings.aiModelPreference})`)

    const suggestion = await generateStructuredAnalysis<{ action: string; reason: string }>(
      prompt,
      suggestionSchema,
      aiSettings.aiModelPreference,
      {
        userId,
        operation: 'daily_coach_suggestion',
        entityType: 'Report',
        entityId: undefined
      }
    )

    logger.log('Suggestion generated', {
      action: suggestion.action,
      reasonChars: suggestion.reason?.length ?? 0
    })

    // Save suggestion as report
    const report = await prisma.report.create({
      data: {
        userId,
        type: 'DAILY_SUGGESTION',
        status: 'COMPLETED',
        dateRangeStart: todayDateOnly,
        dateRangeEnd: todayDateOnly,
        modelVersion: aiSettings.aiModelPreference,
        suggestions: suggestion as any
      }
    })

    logger.log('Suggestion saved', { reportId: report.id })

    await emailNewRecommendation({
      userId,
      today: todayDateOnly,
      eventKey: `DAILY_SUGGESTION_${report.id}`,
      decision: getDecisionLabel(suggestion.action, true),
      reasoning: suggestion.reason,
      source,
      timezone,
      preferences: emailPrefs
    })

    return {
      success: true,
      reportId: report.id,
      userId,
      suggestion
    }
  }
})
