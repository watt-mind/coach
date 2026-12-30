import { formatAthleteIdentity } from '../athlete-identity'
import { HEALTH_SAFETY_RULES } from '../coach-safety'
import type { Prisma } from '@prisma/client'
import { AbortTaskRunError } from '@trigger.dev/sdk/v3'
import { prisma } from '../db'
import { generateStructuredAnalysis } from '../gemini'
import { wellnessRepository } from '../repositories/wellnessRepository'
import { getUserAiSettings } from '../ai-user-settings'
import { auditLogRepository } from '../repositories/auditLogRepository'
import { getUserLocalDate, getUserTimezone } from '../date'
import { triggerDailyCheckinIfNeeded } from './checkin-service'
import { checkQuota } from '../quotas/engine'
import { renewRecommendationAfterWebhook } from '../recommendation-renewal'
import { isRetryAttempt, willRetryTask, type TaskAttemptContext } from '../task-retry'
import { formatPromptSkinTemperature, formatPromptWeight } from '../ai-prompt-format'
import {
  ownedWhoopSleep,
  skinTemperature,
  getMoodLabel,
  getStressLabel,
  getFatigueLabel,
  getSorenessLabel,
  getMotivationLabel,
  getHydrationLabel,
  getInjuryLabel,
  normalizeStressScore,
  getCanonicalWellnessStress,
  getWellnessAnalysisInputs,
  getWellnessEventInputs,
  hasWellnessAnalysisData,
  WELLNESS_ANALYSIS_INPUT_FIELDS
} from '../wellness'
import {
  formatWellnessEventsForPrompt,
  getActiveWellnessEventsForDate,
  getWellnessEventOverlaysForUser,
  hasOutdatedEvent,
  type WellnessEventOverlay
} from './wellnessEventService'
import { ANALYSIS_LOOKBACK_DAYS, analysisDaysAfter } from '../wellness-analysis-reset'
import { formatReadiness } from '../../../shared/readiness'
import { getReadinessScale } from '../readiness-scale'
import { isAthleteEntry, recordedSleepHours } from '../wellness-edits'
import { applyMeasurementCorrections } from './bodyMeasurementService'

// Define the schema for the AI analysis
const wellnessAnalysisSchema = {
  type: 'object',
  properties: {
    executive_summary: {
      type: 'string',
      description: "A concise summary of the athlete's overall wellness state."
    },
    status: {
      type: 'string',
      description: "The readiness status: 'READY', 'CAUTION', or 'REST'.",
      enum: ['READY', 'CAUTION', 'REST']
    },
    sections: {
      type: 'array',
      description: 'Detailed analysis broken down by category.',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: "Section title (e.g., 'Sleep Analysis')" },
          content: { type: 'string', description: 'Detailed analysis content.' },
          type: {
            type: 'string',
            description: 'Category of the section.',
            enum: ['SLEEP', 'HRV', 'RECOVERY', 'SUBJECTIVE', 'TRENDS']
          }
        },
        required: ['title', 'content', 'type']
      }
    },
    recommendations: {
      type: 'array',
      description: 'Actionable advice for the athlete.',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Recommendation title.' },
          description: { type: 'string', description: 'Detailed recommendation.' },
          type: {
            type: 'string',
            description: 'Type of recommendation.',
            enum: ['TRAINING', 'LIFESTYLE', 'NUTRITION']
          }
        },
        required: ['title', 'description', 'type']
      }
    }
  },
  required: ['executive_summary', 'status', 'sections', 'recommendations']
}

/**
 * For webhooks that bring new wellness data: renews the advice of the day if it was made before, for
 * athletes with automatic readiness. To save tokens, a webhook never starts the first advice of a
 * day. A failure doesn't fail the import.
 */
export async function triggerReadinessCheckIfNeeded(userId: string) {
  try {
    const { aiAutoAnalyzeReadiness } = await getUserAiSettings(userId)
    if (!aiAutoAnalyzeReadiness) return
    await renewRecommendationAfterWebhook(userId, await getUserTimezone(userId))
  } catch (error) {
    console.error('Failed to renew the recommendation after a webhook:', error)
  }
}

/** A missing measurement must not read as a value, such as `null%` or an average of 0. */
function withUnit(value: number | null | undefined, unit = '') {
  return value == null ? 'N/A' : `${value}${unit}`
}

function average(values: (number | null)[], decimals: number, unit: string) {
  const known = values.filter((value): value is number => value != null)
  if (known.length === 0) return 'N/A'
  return `${(known.reduce((sum, value) => sum + value, 0) / known.length).toFixed(decimals)}${unit}`
}

const EARLIER_DAY_FIELDS = { id: true, date: true, history: true, tags: true, comments: true }
type EarlierDay = Prisma.WellnessGetPayload<{ select: typeof EARLIER_DAY_FIELDS }>

/** What a run reads besides its own record. */
interface AnalysisContext {
  earlierDays: EarlierDay[]
  /** As corrected in Measurements */
  weight: number | null
  events?: {
    read: WellnessEventOverlay[]
    options: Parameters<typeof getWellnessEventOverlaysForUser>[1]
  }
}

function getEarlierDays(userId: string, date: Date, ids: string[] = []) {
  const first = new Date(date.getTime() - ANALYSIS_LOOKBACK_DAYS * 86_400_000)
  return wellnessRepository.getForUser(userId, {
    // By id too, so that a day that was moved away since is still compared
    where: { OR: [{ date: { gte: first, lt: date } }, { id: { in: ids } }] },
    select: EARLIER_DAY_FIELDS
  }) as Promise<EarlierDay[]>
}

/** Whether an earlier day, the weight or a wellness event was corrected since the run read them. */
async function isContextOutdated(
  snapshot: Prisma.WellnessGetPayload<object>,
  context: AnalysisContext
) {
  const [measured] = await applyMeasurementCorrections(snapshot.userId, [snapshot])
  if (measured!.weight !== context.weight) return true

  if (context.events) {
    const { read, options } = context.events
    const events = await getWellnessEventOverlaysForUser(snapshot.userId, options)
    if (hasOutdatedEvent(read, events)) return true
  }

  const read = new Map(context.earlierDays.map((day) => [day.id, day]))
  const days = await getEarlierDays(snapshot.userId, snapshot.date, [...read.keys()])
  return days.some((day) => {
    const before = read.get(day.id)
    const entries = ((day.history as any[]) || [])
      .slice(((before?.history as any[]) || []).length)
      .filter(isAthleteEntry)
    if (entries.length === 0) return false
    const reach = analysisDaysAfter(
      entries.flatMap((entry) => entry.changedFields ?? Object.keys(entry.changes ?? {})),
      getWellnessEventInputs(before ?? {}) !== getWellnessEventInputs(day)
    )
    return [before?.date ?? day.date, day.date].some((date) => {
      const distance = (snapshot.date.getTime() - date.getTime()) / 86_400_000
      return distance > 0 && distance <= reach
    })
  })
}

/**
 * Stores the outcome of a run that started from `snapshot`, unless the record's inputs
 * changed or another run published in the meantime. Returns whether it was stored.
 */
async function saveAnalysisOutcome(
  snapshot: Prisma.WellnessGetPayload<object>,
  data: Prisma.WellnessUpdateInput,
  context: AnalysisContext | undefined,
  attempt = 1
): Promise<boolean> {
  const current = await prisma.wellness.findUnique({ where: { id: snapshot.id } })
  if (!current) return false

  const newEntries = ((current.history as any[]) || []).slice(
    ((snapshot.history as any[]) || []).length
  )
  const eventsChanged = getWellnessEventInputs(current) !== getWellnessEventInputs(snapshot)
  const isEventEdited =
    eventsChanged &&
    newEntries.some(
      (entry) =>
        isAthleteEntry(entry) &&
        ['tags', 'comments'].some(
          (field) => entry.changedFields?.includes(field) || entry.changes?.[field]
        )
    )
  const isCurrent =
    !isEventEdited && getWellnessAnalysisInputs(current) === getWellnessAnalysisInputs(snapshot)
  let write = data

  if (!isCurrent) {
    // A user edit already reset the status, so PROCESSING would then belong to a newer run.
    const resetByEdit =
      isEventEdited ||
      newEntries.some(
        (entry) =>
          entry.source === 'manual_edit' &&
          entry.changedFields?.some((field: string) =>
            WELLNESS_ANALYSIS_INPUT_FIELDS.includes(field)
          )
      )
    if (resetByEdit || current.aiAnalysisStatus !== 'PROCESSING') return false
    write = { aiAnalysisStatus: 'NOT_STARTED' }
  } else if (context && (await isContextOutdated(snapshot, context))) {
    // The correction has reset this day as well, so PROCESSING would belong to a newer run.
    return false
  } else if (
    data.aiAnalysisStatus === 'FAILED' &&
    current.aiAnalyzedAt?.getTime() !== snapshot.aiAnalyzedAt?.getTime()
  ) {
    return false
  }

  try {
    await prisma.wellness.update({
      // `updatedAt` rejects the write if the record changes after the read above.
      where: { id: current.id, updatedAt: current.updatedAt },
      data: write
    })
  } catch (error: any) {
    if (error.code !== 'P2025' || attempt >= 3) throw error
    return saveAnalysisOutcome(snapshot, data, context, attempt + 1)
  }

  return isCurrent
}

export async function analyzeWellness(
  wellnessId: string,
  userId: string,
  context?: TaskAttemptContext,
  counted = true
) {
  // Fetch the wellness record
  const wellness = await prisma.wellness.findUnique({
    where: { id: wellnessId }
  })

  if (!wellness) {
    throw new AbortTaskRunError('Wellness record not found')
  }

  // The row stays PROCESSING between attempts, so another status means that a newer run or an
  // edit has replaced this run.
  if (isRetryAttempt(context)) {
    const { count } = await prisma.wellness.updateMany({
      where: { id: wellnessId, aiAnalysisStatus: 'PROCESSING' },
      data: { aiAnalysisStatus: 'PROCESSING' }
    })
    if (count === 0) return { success: true, skipped: true, reason: 'SUPERSEDED' }
  }

  let analysisContext: AnalysisContext | undefined

  try {
    const timezone = await getUserTimezone(userId)
    const today = getUserLocalDate(timezone)
    const canonicalStress = getCanonicalWellnessStress(wellness)
    const sleepHours = recordedSleepHours(wellness)

    // 1. Skip if future date
    if (wellness.date > today) {
      console.log(
        `[WellnessAnalysis] Skipping analysis for future date ${wellness.date.toISOString()} (today is ${today.toISOString()})`
      )
      await prisma.wellness.update({
        where: { id: wellnessId },
        data: { aiAnalysisStatus: 'NOT_STARTED' }
      })
      return { success: true, skipped: true, reason: 'FUTURE_DATE' }
    }

    // 2. Check for data presence
    if (!hasWellnessAnalysisData(wellness)) {
      console.log(
        `[WellnessAnalysis] Skipping analysis for empty record on ${wellness.date.toISOString()}`
      )
      await prisma.wellness.update({
        where: { id: wellnessId },
        data: { aiAnalysisStatus: 'SKIPPED_EMPTY' }
      })
      return { success: true, skipped: true, reason: 'EMPTY_RECORD' }
    }

    // Read before what the prompt is built from, so that no correction goes unnoticed.
    const earlierDays = await getEarlierDays(userId, wellness.date)
    const [measured] = await applyMeasurementCorrections(userId, [wellness])
    analysisContext = { earlierDays, weight: measured!.weight }

    // Fetch 30-day history for context
    const endDate = wellness.date
    const startDate = new Date(wellness.date)
    // The day itself is one of the 30
    startDate.setUTCDate(startDate.getUTCDate() - 29)

    const eventContextStartDate = new Date(wellness.date)
    eventContextStartDate.setUTCDate(eventContextStartDate.getUTCDate() - 14)

    const eventOptions = {
      startDate: eventContextStartDate,
      endDate,
      loggedEventsTimezone: timezone
    }
    const [user, aiSettings, wellnessEvents] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { language: true, temperatureUnits: true, weightUnits: true }
      }),
      getUserAiSettings(userId),
      getWellnessEventOverlaysForUser(userId, eventOptions)
    ])
    analysisContext.events = { read: wellnessEvents, options: eventOptions }

    try {
      await checkQuota(userId, 'wellness_analysis')
    } catch (quotaError: any) {
      if (quotaError.statusCode === 429) {
        console.log(`[WellnessAnalysis] Quota exceeded for user ${userId}`)
        await prisma.wellness.update({
          where: { id: wellnessId },
          data: { aiAnalysisStatus: 'QUOTA_EXCEEDED' }
        })
        return { success: false, reason: 'QUOTA_EXCEEDED' }
      }
      throw quotaError
    }

    const activeWellnessEvents = getActiveWellnessEventsForDate(wellnessEvents, wellness.date)
    const activeWellnessEventsContext =
      activeWellnessEvents.length > 0
        ? activeWellnessEvents
            .map((event) => `${event.label}${event.description ? ` (${event.description})` : ''}`)
            .join(', ')
        : 'None'
    const wellnessEventsContext = formatWellnessEventsForPrompt(
      wellnessEvents,
      timezone,
      'WELLNESS EVENT CONTEXT (Last 14 Days)'
    )

    const history = await wellnessRepository.getForUser(userId, {
      startDate,
      endDate,
      select: {
        date: true,
        hrv: true,
        hrvSdnn: true,
        restingHr: true,
        sleepHours: true,
        sleepSecs: true,
        sleepScore: true,
        recoveryScore: true,
        readiness: true,
        lastSource: true,
        history: true,
        stress: true,
        fatigue: true,
        soreness: true
      },
      orderBy: { date: 'asc' }
    })

    const historySleepHours = history.map(recordedSleepHours).filter((hours) => hours != null)

    const readinessScale = await getReadinessScale(userId)

    // Format recent history (last 5 days) for trend context
    const firstRecentDay = new Date(wellness.date)
    firstRecentDay.setUTCDate(firstRecentDay.getUTCDate() - 4)
    const recentHistory = history
      .filter((h) => h.date >= firstRecentDay)
      .map((h) => {
        const date = h.date.toISOString().split('T')[0]
        const parts = [`- ${date}:`]
        if (h.hrv) parts.push(`HRV(rMSSD):${Math.round(h.hrv)}`)
        if (h.hrvSdnn) parts.push(`HRV(SDNN):${Math.round(h.hrvSdnn)}`)
        if (h.restingHr) parts.push(`RHR:${h.restingHr}`)
        const hours = recordedSleepHours(h)
        if (hours != null) parts.push(`Sleep:${hours.toFixed(1)}h`)
        if (h.recoveryScore != null) parts.push(`Rec:${h.recoveryScore}%`)
        if (h.readiness != null) {
          parts.push(`Ready:${formatReadiness(h.readiness, { ...h, readinessScale })}`)
        }
        return parts.join(' ')
      })
      .join('\n')

    // Construct the prompt
    const readinessLabel =
      wellness.readiness == null
        ? 'N/A'
        : formatReadiness(wellness.readiness, { ...wellness, readinessScale })

    // Extract detailed metrics from raw JSON (Whoop/Intervals source)
    const rawData = wellness.rawJson as any

    // 1. Sleep Metrics (Handle root level or nested structure)
    let sleepDetails = ''
    const sleepObj = ownedWhoopSleep(wellness)

    if (sleepObj?.score) {
      const s = sleepObj.score
      const stages = s.stage_summary
      const toHours = (ms: number) => (ms / (1000 * 60 * 60)).toFixed(1)

      sleepDetails = `
    DETAILED SLEEP METRICS (Whoop):
    - Performance: ${s.sleep_performance_percentage}%
    - Efficiency: ${s.sleep_efficiency_percentage?.toFixed(1)}%
    - Consistency: ${s.sleep_consistency_percentage}%
    - Respiratory Rate: ${s.respiratory_rate?.toFixed(1)} rpm
    - Sleep Needed: ${toHours(s.sleep_needed?.baseline_milli)}h (Strain Demand: ${toHours(s.sleep_needed?.need_from_recent_strain_milli)}h, Sleep Debt: ${toHours(s.sleep_needed?.need_from_sleep_debt_milli)}h)
    - Stages:
      * Deep (SWS): ${toHours(stages.total_slow_wave_sleep_time_milli)}h
      * REM: ${toHours(stages.total_rem_sleep_time_milli)}h
      * Light: ${toHours(stages.total_light_sleep_time_milli)}h
      * Awake: ${toHours(stages.total_awake_time_milli)}h
      * Disturbances: ${stages.disturbance_count}`
    }

    // 2. Advanced Context (eFTP, Skin Temp, Ramp Rate)
    let advancedContext = ''
    if (rawData?.sportInfo?.[0]) {
      const sport = rawData.sportInfo[0]
      if (sport.eftp) advancedContext += `- Estimated FTP (eFTP): ${sport.eftp.toFixed(0)} W\n`
      if (sport.pMax) advancedContext += `- Max Power (pMax): ${sport.pMax.toFixed(0)} W\n`
      if (sport.wPrime)
        advancedContext += `- W' (Anaerobic Capacity): ${sport.wPrime.toFixed(0)} J\n`
    }
    if (rawData?.rampRate !== undefined && rawData?.rampRate !== null) {
      advancedContext += `- Ramp Rate: ${rawData.rampRate.toFixed(1)} (Training Load Trend)\n`
    }
    const skinTemp = skinTemperature(wellness)
    if (skinTemp != null) {
      advancedContext += `- Skin Temp: ${formatPromptSkinTemperature(skinTemp, user?.temperatureUnits)}\n`
    }

    const prompt = `

        Analyze this athlete's daily wellness data as an expert **${aiSettings.aiPersona}** coach.

        Adapt your tone and recommendations to match your **${aiSettings.aiPersona}** persona.

        Preferred Language: ${user?.language || 'English'} (CRITICAL: ALL analysis, summaries, and recommendations MUST be written in this language)

    

        ATHLETE:

${formatAthleteIdentity(aiSettings)}

        CURRENT DAY (${wellness.date.toISOString().split('T')[0]}):

        - Recovery Score: ${withUnit(wellness.recoveryScore, '%')}

        - Resting HR: ${withUnit(wellness.restingHr, ' bpm')}

        - HRV (rMSSD): ${wellness.hrv ? wellness.hrv + ' ms' : 'N/A'}

        - HRV (SDNN): ${wellness.hrvSdnn ? wellness.hrvSdnn + ' ms' : 'N/A'}

        - Sleep: ${withUnit(sleepHours, ' hours')} (Score: ${withUnit(wellness.sleepScore)})

        - Readiness: ${readinessLabel}

        - Subjective:

          * Stress: ${canonicalStress ? normalizeStressScore(canonicalStress) + '/10' : 'N/A'} (${getStressLabel(canonicalStress)})

          * Fatigue: ${wellness.fatigue ? wellness.fatigue + '/10' : 'N/A'} (${getFatigueLabel(wellness.fatigue)})

                * Soreness: ${wellness.soreness ? wellness.soreness + '/10' : 'N/A'} (${getSorenessLabel(wellness.soreness)})

                * Mood: ${wellness.mood ? wellness.mood + '/10' : 'N/A'} (${getMoodLabel(wellness.mood)})

                * Motivation: ${wellness.motivation ? wellness.motivation + '/10' : 'N/A'} (${getMotivationLabel(wellness.motivation)})

                * Hydration: ${wellness.hydration || 'N/A'} (${getHydrationLabel(wellness.hydration)})

                * Injury: ${wellness.injury || 'None'} (${getInjuryLabel(wellness.injury)})

              - Vitals: SpO2 ${withUnit(wellness.spO2, '%')}, Weight ${formatPromptWeight(measured!.weight, user?.weightUnits)}

        ${sleepDetails}

        ACTIVE WELLNESS EVENTS TODAY:
        - ${activeWellnessEventsContext}
    
    ADVANCED CONTEXT:
    ${advancedContext}

    ${wellnessEventsContext}
    
    RECENT DAILY HISTORY (Last 5 Days):
    ${recentHistory}

    30-DAY AVERAGES:
    - Average HRV (rMSSD): ${average(
      history.map((h) => h.hrv || null),
      0,
      ' ms'
    )}
    - Average RHR: ${average(
      history.map((h) => h.restingHr || null),
      0,
      ' bpm'
    )}
    - Average Sleep: ${average(historySleepHours, 1, ' hours')}

    TASK:
    Provide a comprehensive analysis of the athlete's recovery status and readiness to train.
    1. Evaluate key metrics (HRV, Sleep, Recovery) against the 30-day context AND the recent 5-day trend.
    2. Identify any warning signs (e.g., high fatigue, low HRV trend, sudden drop in readiness).
    3. Provide actionable recommendations for today's training (e.g., push hard, active recovery, rest).
    4. Note any subjective factors (stress, soreness) that might impact performance.
    5. Treat any metric shown as "N/A" as missing data, not a low or high score.
    6. Do not infer, estimate, or invent subjective scores when they are missing. If stress is "N/A", say it was not reported today.
    7. If a wellness event such as sickness, injury, travel, alcohol, or another synced context marker overlaps this date, explicitly connect it to any abnormal HRV, RHR, sleep, or readiness changes instead of treating those changes as random.
    ${HEALTH_SAFETY_RULES}
    Output JSON format matching the schema.
  `

    // Generate analysis using Gemini
    const analysis = await generateStructuredAnalysis(
      prompt,
      wellnessAnalysisSchema,
      aiSettings.aiModelPreference,
      {
        userId,
        operation: 'wellness_analysis',
        entityType: 'Wellness',
        entityId: wellnessId,
        counted
      }
    )

    // Save the result
    const published = await saveAnalysisOutcome(
      wellness,
      {
        aiAnalysisJson: analysis as any, // Cast to any for Prisma JSON compatibility
        aiAnalysisStatus: 'COMPLETED',
        aiAnalyzedAt: new Date()
      },
      analysisContext
    )

    if (!published) {
      return { success: false, skipped: true, reason: 'INPUTS_CHANGED' }
    }

    // Trigger daily check-in if needed (after wellness analysis so it has context)
    await triggerDailyCheckinIfNeeded(userId)

    return {
      success: true,
      wellnessId,
      analysis
    }
  } catch (error: any) {
    console.error('Wellness analysis failed:', error)

    if (!willRetryTask(error, context)) {
      await saveAnalysisOutcome(wellness, { aiAnalysisStatus: 'FAILED' }, analysisContext)
    }

    throw error
  }
}
