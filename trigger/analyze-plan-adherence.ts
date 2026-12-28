import { withPlanOfLeg } from '../server/utils/plan-leg'
import { formatStressScore } from '../shared/training-load'
import { formatAthleteIdentity } from '../server/utils/athlete-identity'
import './init'
import type { PlannedWorkout } from '@prisma/client'
import { AbortTaskRunError, logger, task } from '@trigger.dev/sdk/v3'
import { generateStructuredAnalysis } from '../server/utils/gemini'
import { prisma } from '../server/utils/db'
import { attachStreamToWorkout } from '../server/utils/repositories/workoutStreamRepository'
import { userReportsQueue } from './queues'
import { queueWorkoutInsightEmail } from '../server/utils/workout-insight-email'
import {
  formatCompletedExercisesForPrompt,
  formatStructuredPlanForPrompt,
  isStrengthStructure
} from './utils/planned-workout-targets'
import { sportSettingsRepository } from '../server/utils/repositories/sportSettingsRepository'
import { findWorkoutFtp } from '../server/utils/workout-ftp'
import { resolveWorkoutExportContext } from '../server/utils/workout-export-settings'
import { indoorFtpFor, isIndoorRide } from '../shared/indoor-ftp'
import { checkQuota } from '../server/utils/quotas/engine'
import { hasRetriedRunUsage, releaseRunUsage } from '../server/utils/quotas/run-usage'
import {
  buildWorkoutAnalysisFactsV2,
  formatActualIntervalsForPrompt,
  getActualIntervalsSourceForAnalysis,
  resolveIntervalRefs
} from '../server/utils/workout-analysis-facts'
import { isDeepStrictEqual } from 'node:util'
import { v5 as uuidv5 } from 'uuid'
import { BACKGROUND_AI_RETRY, isRetryAttempt } from '../server/utils/task-retry'
import {
  ANALYSIS_RESULT_STATUSES,
  getFailedAttemptStatus,
  getOwnedAnalysisStatuses,
  SUPERSEDED_RUN_RESULT
} from '../server/utils/analysis-run'
import { isAnalysisProcessing } from '../shared/analysis-status'
import { formatCadenceWithUnit, resolveCadenceUnit, workoutCadence } from '../shared/cadence'

interface AdherenceAnalysis {
  overallScore: number
  intensityScore?: number
  durationScore?: number
  executionScore?: number
  cadenceScore?: number
  summary: string
  deviations: Array<{
    metric: string
    planned: string
    actual: string
    deviation: string
    impact: string
  }>
  recommendations?: string[]
}

// Gemini is sent `description` but not `maxLength`, so the descriptions are what keeps the model
// from running on inside one field (CW-569). Far longer text is shortened after the call.
export const adherenceSchema = {
  type: 'object',
  properties: {
    overallScore: {
      type: 'integer',
      minimum: 0,
      maximum: 100,
      description: '0-100 score of overall adherence'
    },
    intensityScore: {
      type: 'integer',
      minimum: 0,
      maximum: 100,
      description: '0-100 score for intensity adherence'
    },
    durationScore: {
      type: 'integer',
      minimum: 0,
      maximum: 100,
      description: '0-100 score for duration adherence'
    },
    executionScore: {
      type: 'integer',
      minimum: 0,
      maximum: 100,
      description: '0-100 score for structured execution'
    },
    cadenceScore: {
      type: 'integer',
      minimum: 0,
      maximum: 100,
      description: '0-100 score for cadence adherence'
    },
    summary: { type: 'string', description: 'Executive summary of adherence' },
    deviations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          metric: {
            type: 'string',
            maxLength: 60,
            description: "Short metric name, e.g. 'Duration' (max 60 characters)"
          },
          planned: {
            type: 'string',
            maxLength: 40,
            description: "One short planned value, e.g. '36m' or '330W' (max 40 characters)"
          },
          actual: {
            type: 'string',
            maxLength: 40,
            description: "One short measured value, e.g. '41m' or '312W' (max 40 characters)"
          },
          deviation: {
            type: 'string',
            maxLength: 40,
            description: "One short difference, e.g. '+15%' (max 40 characters)"
          },
          impact: {
            type: 'string',
            maxLength: 300,
            description: 'Impact on training goal, one sentence (max 300 characters)'
          }
        }
      }
    },
    recommendations: {
      type: 'array',
      items: { type: 'string' }
    }
  },
  required: ['overallScore', 'summary', 'deviations']
}

/** Has an allowance of its own, so that it neither uses up nor waits for the workout analyses. */
const OPERATION = 'analyze_plan_adherence'

// One budget for all in-process attempts of the call, inside the task's 300s limit (CW-613).
const PLAN_ADHERENCE_AI_TIMEOUT_MS = 180_000

/** What the comparison takes from the plan. Its other fields change with every sync. */
function prescriptionOf(plan: PlannedWorkout) {
  const { title, type, durationSec, tss, workIntensity, description, structuredWorkout } = plan
  return { title, type, durationSec, tss, workIntensity, description, structuredWorkout }
}

/**
 * The record that a request claims. Its other attempts compute the same id, and so tell their record
 * from that of a later request. Without a time, the requests cannot be told apart.
 */
function recordIdOf(payload: {
  workoutId: string
  plannedWorkoutId: string
  requestedAt?: string
}) {
  const { workoutId, plannedWorkoutId, requestedAt } = payload
  if (!requestedAt) return undefined
  const name = JSON.stringify(['plan-adherence', workoutId, plannedWorkoutId, requestedAt])
  return uuidv5(name, uuidv5.URL)
}

/**
 * Takes the comparison record for a new run. The lock on the activity makes a relink or a second
 * run wait, so a result of the plan it belongs to now is never removed.
 */
function claimComparison(payload: {
  workoutId: string
  plannedWorkoutId: string
  requestedAt?: string
}) {
  const { workoutId, plannedWorkoutId, requestedAt } = payload
  return prisma.$transaction(async (tx) => {
    const [link] = await tx.$queryRaw<Array<{ plannedWorkoutId: string | null }>>`
      SELECT "plannedWorkoutId" FROM "Workout" WHERE "id" = ${workoutId} FOR NO KEY UPDATE`
    if (link?.plannedWorkoutId !== plannedWorkoutId) return { done: SUPERSEDED_RUN_RESULT }

    const current = await tx.planAdherence.findUnique({
      where: { workoutId },
      select: { plannedWorkoutId: true, analysisStatus: true, analyzedAt: true, updatedAt: true }
    })
    if (current?.plannedWorkoutId === plannedWorkoutId) {
      // Asked for twice: the other run has answered this request, or is about to
      if (
        current.analysisStatus === 'COMPLETED' &&
        requestedAt &&
        current.analyzedAt &&
        current.analyzedAt > new Date(requestedAt)
      ) {
        return { done: { success: true, workoutId } }
      }
      if (isAnalysisProcessing(current.analysisStatus, current.updatedAt)) {
        return { done: SUPERSEDED_RUN_RESULT }
      }
    }

    // Results for an earlier plan must not show up as this one's
    await tx.planAdherence.deleteMany({
      where: { workoutId, plannedWorkoutId: { not: plannedWorkoutId } }
    })

    const id = recordIdOf(payload)
    // Create/Update initial adherence record
    const record = await tx.planAdherence.upsert({
      where: { workoutId },
      create: {
        id,
        workoutId,
        plannedWorkoutId,
        analysisStatus: 'PROCESSING'
      },
      update: {
        id,
        analysisStatus: 'PROCESSING'
      },
      select: { id: true }
    })
    return { record }
  })
}

function assertValidScores(analysis: AdherenceAnalysis) {
  const { overallScore, intensityScore, durationScore, executionScore, cadenceScore } = analysis
  for (const score of [overallScore, intensityScore, durationScore, executionScore, cadenceScore]) {
    if (score != null && !(score >= 0 && score <= 100)) {
      throw new Error(`The AI returned an adherence score outside 0-100: ${score}`)
    }
  }
}

/**
 * The sport settings with the threshold power the workout is measured against. The power zones move
 * with it, because they are stored in watts for the threshold of today.
 */
export function withWorkoutFtp<T extends { ftp?: number | null; powerZones?: unknown }>(
  sportSettings: T | null | undefined,
  ftp: number | null
) {
  if (!sportSettings || sportSettings.ftp === ftp) return sportSettings
  const share = ftp && sportSettings.ftp ? ftp / sportSettings.ftp : null
  const scale = (watts: unknown) =>
    typeof watts === 'number' && share ? Math.round(watts * share) : watts
  const zones = Array.isArray(sportSettings.powerZones) ? sportSettings.powerZones : []
  return {
    ...sportSettings,
    ftp,
    powerZones: ftp
      ? zones.map((zone: any) => ({ ...zone, min: scale(zone.min), max: scale(zone.max) }))
      : []
  }
}

/**
 * The FTP that the watts of an indoor plan came from: the one it was generated with, else the indoor
 * one. Null outside, and for a ride from Intervals.icu, which has the FTP that applied to it.
 */
export function findIndoorPlanFtp(workout: any, plan: any, sportSettings: any): number | null {
  if (workout.source === 'intervals' && workout.ftp) return null
  if (!isIndoorRide(plan?.type)) return null
  const snapshot = plan?.lastGenerationSettingsSnapshot ?? plan?.createdFromSettingsSnapshot
  return Number(snapshot?.thresholds?.ftp) || indoorFtpFor(plan.type, sportSettings)
}

/**
 * The FTP that the watts of the plan's export came from, which the athlete rode to. Null where the
 * plan kept none, and for an indoor ride from Intervals.icu, which has the FTP that applied to it.
 */
function findSentPlanFtp(workout: any, plan: any): number | null {
  if (workout.source === 'intervals' && workout.ftp && isIndoorRide(plan?.type)) return null
  return resolveWorkoutExportContext({ workout: plan }).ftp
}

export function buildPlanAdherencePrompt(workout: any, plan: any, sportSettings?: any): string {
  const ftp = sportSettings?.ftp || workout.ftp || null
  // The effort is measured against the FTP of the ride, the plan's watts against the one they had
  const plannedFtp = findSentPlanFtp(workout, plan) ?? ftp
  const planSettings = plannedFtp === ftp ? sportSettings : { ...sportSettings, plannedFtp }
  const isStrengthPlan = isStrengthStructure(plan.structuredWorkout)
  const structuredPlan = formatStructuredPlanForPrompt(plan.structuredWorkout, {
    ftp: plannedFtp,
    thresholdPace: sportSettings?.thresholdPace,
    workoutType: plan.type || workout.type
  })
  // Without the general FTP, which `findWorkoutFtp` refused where none is set
  const athlete = { lthr: workout.user?.lthr, maxHr: workout.user?.maxHr }
  const refs = resolveIntervalRefs(workout, planSettings, athlete)
  const actualIntervals = formatActualIntervalsForPrompt(workout, plan, refs)
  const actualIntervalsSource = getActualIntervalsSourceForAnalysis(workout, plan, refs)
  const adherenceFacts = buildWorkoutAnalysisFactsV2({
    workout,
    sportSettings: planSettings,
    plannedWorkout: plan,
    userProfile: {
      ...athlete,
      language: workout.user?.language || null
    }
  }).adherence
  const actualIntervalsSourceLabel =
    actualIntervalsSource === 'detected'
      ? 'stream-detected intervals (fallback because synced interval blocks were missing or weak)'
      : actualIntervalsSource === 'raw'
        ? 'synced raw intervals'
        : 'none'

  let zoneDefinitions = ''
  if (sportSettings) {
    zoneDefinitions += `\n      ## Defined Training Zones (Reference)\n`
    if (sportSettings.ftp) zoneDefinitions += `      - **FTP**: ${sportSettings.ftp} W\n`
    if (sportSettings.ftp && plannedFtp !== ftp)
      zoneDefinitions += `      - The plan's power targets were set with an FTP of ${plannedFtp} W\n`
    if (sportSettings.lthr) zoneDefinitions += `      - **LTHR**: ${sportSettings.lthr} bpm\n`

    if (sportSettings.hrZones && Array.isArray(sportSettings.hrZones)) {
      zoneDefinitions += '      - **Heart Rate Zones**:\n'
      sportSettings.hrZones.forEach((z: any) => {
        zoneDefinitions += `        - ${z.name}: ${z.min}-${z.max} bpm\n`
      })
    }

    if (sportSettings.powerZones && Array.isArray(sportSettings.powerZones)) {
      zoneDefinitions += '      - **Power Zones**:\n'
      sportSettings.powerZones.forEach((z: any) => {
        zoneDefinitions += `        - ${z.name}: ${z.min}-${z.max} W\n`
      })
    }
  }

  return `Analyze the adherence of this completed workout to the planned workout.
      
      PLANNED:
      - Title: ${plan.title}
      - Type: ${plan.type}
      - Duration: ${plan.durationSec ? Math.round(plan.durationSec / 60) + 'm' : 'N/A'}
      - TSS: ${plan.tss || 'N/A'}
      - Intensity: ${plan.workIntensity ? (plan.workIntensity * 100).toFixed(0) + '%' : 'N/A'}
      - Description: ${plan.description || 'N/A'}
      - Structured Plan:
      ${structuredPlan}
      
      COMPLETED:
      - Duration: ${Math.round(workout.durationSec / 60)}m
      - Training load: ${formatStressScore(workout) || 'N/A'}
      - Avg Power: ${workout.averageWatts || 'N/A'}W
      - Avg Cadence: ${formatCadenceWithUnit(
        workoutCadence(workout, workout.averageCadence || null),
        workout.type,
        ''
      )}
      - Norm Power: ${workout.normalizedPower || 'N/A'}W
      - Avg HR: ${workout.averageHr || 'N/A'}bpm
      - Description: ${workout.description || 'N/A'}
      
      ACTUAL INTERVALS:
      - Source: ${actualIntervalsSourceLabel}
      ${actualIntervals}
${
  isStrengthPlan || workout.exercises?.length
    ? `
      COMPLETED EXERCISES:
${formatCompletedExercisesForPrompt(workout.exercises)}
`
    : ''
}
      DETECTED ADHERENCE FACTS:
      - Completion vs Plan: ${adherenceFacts.completionPct ?? 'N/A'}%
      - Duration vs Plan: ${adherenceFacts.durationVsPlanPct ?? 'N/A'}%
      - Work Interval Hit Rate: ${adherenceFacts.workIntervalHitRate ?? 'N/A'}%
      - Recovery Hit Rate: ${adherenceFacts.recoveryHitRate ?? 'N/A'}%
      - Cadence Hit Rate: ${adherenceFacts.cadenceHitRate ?? 'N/A'}%
      - Cadence Assessable: ${adherenceFacts.cadenceAssessable ? 'Yes' : 'No'}
      - Structure Matched: ${adherenceFacts.structureMatched ? 'Yes' : 'No'}
      - Execution Classification: ${adherenceFacts.executionClassification}
      - Note: ${isStrengthPlan ? 'Strength plan: judge it by its exercises and sets, not by intervals.' : (adherenceFacts.adherenceReason ?? 'None')}
      ${zoneDefinitions}
      USER CONTEXT:
${formatAthleteIdentity(workout.user)}
      - FTP: ${ftp || 'N/A'}W
      - Preferred Language: ${workout.user.language || 'English'} (CRITICAL: ALL analysis, reasoning, summaries, and feedback MUST be written in this language)
      
      INSTRUCTIONS:
      1. Calculate an overall adherence score (0-100) based on how well the execution matched the plan.
      2. Analyze deviations in Duration, Intensity (Power/HR), and Structure.
      3. Provide specific feedback on what was missed or exceeded.
      4. Compare the "Structured Plan" steps against the "ACTUAL INTERVALS". Did they do the intervals?
      5. For planned intensity, trust numeric structured values (power/hr/pace) as source of truth. Do NOT infer targets from step names/titles.
      6. If actual intervals come from stream-detected fallback, treat them as the best available execution evidence rather than assuming the workout was unstructured.
      7. Cadence adherence is a first-class scoring dimension when cadence is prescribed. Score cadence directly using the detected cadence facts and actual interval cadence values, not the whole-workout average cadence alone.
      8. For steady cadence targets, treat +/- 5 ${resolveCadenceUnit(workout.type)} as on-target. For warmup/cooldown ramps, use a looser judgement based on average cadence and trend consistency.
      9. Weight the final adherence score approximately as: duration 25%, intensity 30%, execution 25%, cadence 20% when cadence is prescribed and Cadence Assessable is Yes. Otherwise leave cadence out of the score and weight the other three proportionally; if it was prescribed, say it could not be assessed rather than that it was missed.
      10. "impact" should describe how the deviation affects the training stimulus (e.g. "Reduced aerobic benefit", "Excessive fatigue risk").
${
  isStrengthPlan
    ? `      11. Compare the "Structured Plan" with "COMPLETED EXERCISES" exercise by exercise: which exercises were done (names can be written differently), number of sets, repetitions, weight in kilograms, duration or distance, and the order within supersets. Warm-up sets are not planned sets unless the plan has them. Missing sets lower the execution score, and other weights or repetitions the intensity score. If no exercises were recorded, say that the sets cannot be judged instead of calling them missed.
`
    : ''
}
      OUTPUT JSON matching the schema.`
}

export const analyzePlanAdherenceTask = task({
  id: 'analyze-plan-adherence',
  retry: BACKGROUND_AI_RETRY,
  queue: userReportsQueue,
  maxDuration: 300,
  run: async (
    payload: { workoutId: string; plannedWorkoutId: string; requestedAt?: string },
    context
  ) => {
    const { workoutId, plannedWorkoutId } = payload

    const linkedWorkout = await prisma.workout.findUnique({
      where: { id: workoutId },
      select: { plannedWorkoutId: true }
    })
    if (!linkedWorkout) throw new AbortTaskRunError('Workout or Plan not found')
    if (linkedWorkout.plannedWorkoutId !== plannedWorkoutId) {
      logger.log('Activity no longer belongs to the plan', { workoutId, plannedWorkoutId })
      return SUPERSEDED_RUN_RESULT
    }

    let [record] = isRetryAttempt(context)
      ? await prisma.planAdherence.updateManyAndReturn({
          where: {
            id: recordIdOf(payload),
            workoutId,
            plannedWorkoutId,
            analysisStatus: { in: getOwnedAnalysisStatuses(context) }
          },
          data: { analysisStatus: 'PROCESSING' },
          select: { id: true }
        })
      : []
    if (!record) {
      // Without a record, or with one from before the request, the earlier attempt failed before it
      // claimed one.
      const existing =
        isRetryAttempt(context) &&
        (await prisma.planAdherence.findUnique({
          where: { workoutId },
          select: { updatedAt: true }
        }))
      const isOlder =
        existing && payload.requestedAt && existing.updatedAt < new Date(payload.requestedAt)
      if (existing && !isOlder) {
        logger.log('Plan adherence analysis was taken over by a newer run', { workoutId })
        return SUPERSEDED_RUN_RESULT
      }

      const claim = await claimComparison(payload)
      if (!claim.record) {
        logger.log('Plan adherence analysis is not needed anymore', { workoutId, plannedWorkoutId })
        return claim.done
      }
      record = claim.record
    }
    // A correction of the activity or the plan deletes the record, and a later run creates another one. This run
    // only writes to its own, so it cannot bring back a result for the old values.
    const recordId = record.id

    // An attempt that ends without a saved comparison takes nothing from the allowance.
    let usage: { userId: string; usageId: string } | undefined
    const releaseUsage = async () => {
      if (usage) await releaseRunUsage({ ...usage, operation: OPERATION })
      usage = undefined
    }

    try {
      // Read after the record exists, so that a correction is either read here or deletes the record.
      const [workoutRecord, plan] = await Promise.all([
        prisma.workout.findUnique({
          where: { id: workoutId },
          include: {
            exercises: {
              include: { exercise: true, sets: { orderBy: { order: 'asc' } } },
              orderBy: { order: 'asc' }
            },
            user: {
              select: {
                ftp: true,
                lthr: true,
                maxHr: true,
                aiPersona: true,
                language: true,
                name: true,
                nickname: true
              }
            }
          }
        }),
        prisma.plannedWorkout.findUnique({ where: { id: plannedWorkoutId } })
      ])
      if (!workoutRecord || !plan) throw new AbortTaskRunError('Workout or Plan not found')
      const leg = await withPlanOfLeg(
        { ...workoutRecord, plannedWorkout: plan },
        { explained: true }
      )
      if (!leg.isPlanComparable) {
        logger.log('The plan names no part for this leg', { workoutId, plannedWorkoutId })
        await prisma.planAdherence.deleteMany({ where: { id: recordId } })
        return { success: false, reason: 'NOT_COMPARABLE' }
      }
      const workout = await attachStreamToWorkout(leg.workout)

      // One threshold for the whole comparison: that of the sport on the day of the workout
      const profile = await sportSettingsRepository.getForActivityType(
        workout.userId,
        workout.type || ''
      )
      const ftp =
        findIndoorPlanFtp(workout, workout.plannedWorkout, profile) ??
        (await findWorkoutFtp(workout.userId, workout))
      // Outside cycling the stored one can be the general FTP instead of that of the sport
      if (ftp) workout.ftp = ftp
      const sportSettings = withWorkoutFtp(profile, ftp)

      // A run takes one unit, also when it is retried after the model has answered.
      const isQuotaCounted = await hasRetriedRunUsage({
        userId: workout.userId,
        entityId: workoutId,
        operation: OPERATION,
        requestedAt: payload.requestedAt,
        attempt: context
      })
      try {
        if (!isQuotaCounted) await checkQuota(workout.userId, OPERATION)
      } catch (quotaError: any) {
        if (quotaError.statusCode === 429) {
          logger.warn('Plan adherence analysis quota exceeded', {
            userId: workout.userId,
            workoutId
          })
          await prisma.planAdherence.updateMany({
            where: { id: recordId, workoutId, plannedWorkoutId },
            data: { analysisStatus: 'QUOTA_EXCEEDED' }
          })
          return { success: false, reason: 'QUOTA_EXCEEDED' }
        }
        throw quotaError
      }

      const prompt = buildPlanAdherencePrompt(
        { ...workout, ftp },
        workout.plannedWorkout,
        sportSettings
      )

      const analysis = await generateStructuredAnalysis<AdherenceAnalysis>(
        prompt,
        adherenceSchema,
        'flash',
        {
          userId: workout.userId,
          operation: OPERATION,
          counted: !isQuotaCounted,
          onUsageLogged: (usageId) => {
            if (!isQuotaCounted) usage = { userId: workout.userId, usageId }
          },
          entityType: 'PlanAdherence',
          entityId: workoutId,
          timeoutMs: PLAN_ADHERENCE_AI_TIMEOUT_MS
        }
      )

      assertValidScores(analysis)

      const currentPlan = await prisma.plannedWorkout.findUnique({
        where: { id: plannedWorkoutId }
      })
      if (currentPlan && !isDeepStrictEqual(prescriptionOf(currentPlan), prescriptionOf(plan))) {
        // A new attempt compares with the changed plan.
        throw new Error('The planned workout changed during the comparison')
      }

      // Save results
      // Only while the activity still belongs to the analyzed plan and was not corrected since
      const saved = await prisma.planAdherence.updateMany({
        where: {
          id: recordId,
          workoutId,
          plannedWorkoutId,
          workout: { plannedWorkoutId },
          analysisStatus: { in: ANALYSIS_RESULT_STATUSES }
        },
        data: {
          overallScore: analysis.overallScore ?? null,
          intensityScore: analysis.intensityScore ?? null,
          durationScore: analysis.durationScore ?? null,
          executionScore: analysis.executionScore ?? null,
          cadenceScore: analysis.cadenceScore ?? null,
          summary: analysis.summary,
          // Optional in the answer. Without a value the previous answer's would stay.
          deviations: analysis.deviations ?? [],
          recommendations: analysis.recommendations ?? [],
          analysisStatus: 'COMPLETED',
          analyzedAt: new Date(),
          modelVersion: 'gemini-2.0-flash'
        }
      })
      if (saved.count === 0) {
        // Moved to another plan while the model answered: an unfinished record is of no use
        await prisma.planAdherence.deleteMany({
          where: {
            workoutId,
            plannedWorkoutId,
            workout: {
              OR: [{ plannedWorkoutId: null }, { plannedWorkoutId: { not: plannedWorkoutId } }]
            }
          }
        })
        // Nothing else will write a result, so the run must not end as completed. No retry either:
        // the athlete may have deleted the analyses.
        const isDiscarded = await prisma.workout.count({
          where: { id: workoutId, plannedWorkoutId, planAdherence: { is: null } }
        })
        if (isDiscarded) {
          throw new AbortTaskRunError(
            'The activity or its plan changed during the analysis. Start the comparison again.'
          )
        }
        logger.log('Plan adherence analysis was taken over by a newer run', { workoutId })
        await releaseUsage()
        return SUPERSEDED_RUN_RESULT
      }
      usage = undefined

      try {
        const emailResult = await queueWorkoutInsightEmail({
          workoutId,
          triggerType: 'on-adherence-ready',
          adherenceSummary: analysis.summary,
          adherenceScore: analysis.overallScore
        })
        logger.log('Workout insight email decision (adherence-ready)', {
          workoutId,
          emailResult
        })
      } catch (emailError) {
        logger.warn('Failed to trigger adherence insight email', { workoutId, error: emailError })
      }

      return { success: true, workoutId }
    } catch (error: any) {
      logger.error('Plan adherence analysis failed', { error })
      await releaseUsage()

      const analysisStatus = getFailedAttemptStatus(error, context)
      await prisma.planAdherence.updateMany({
        where: {
          id: recordId,
          workoutId,
          plannedWorkoutId,
          analysisStatus: { in: getOwnedAnalysisStatuses(context) }
        },
        // The result of an earlier run stays whole: nothing it compared has changed
        data: { analysisStatus }
      })

      throw error
    }
  }
})
