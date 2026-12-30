import { HEALTH_SAFETY_RULES } from '../../utils/coach-safety'
import { assertQuotaAllowed } from '../../utils/quotas/http'
import { AI_FEATURE_QUOTA_MESSAGE } from '../../utils/quotas/messages'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../utils/db'
import { z } from 'zod/v3'
import { requireAuth } from '../../utils/auth-guard'
import { goalRaceDate } from '../../utils/goal-context'
import { calculateAge, formatStoredDay, getUserLocalDate, getUserTimezone } from '../../utils/date'
import { addUtcDays } from '../../utils/plans/insert-weeks'
import { parsePlanStartDate } from '../../utils/plans/start-date'
import { generateStructuredAnalysis } from '../../utils/gemini'

import { trainingPlanRepository } from '../../utils/repositories/trainingPlanRepository'
import {
  baseWeeklyVolumeMinutes,
  calculateWeekTargets,
  describeRecoveryRhythm,
  isRecoveryWeek,
  rhythmWeeksBefore
} from '../../utils/plans/week-targets'
import {
  fallbackDescription,
  fitBlocksToWeeks,
  linearBlocks,
  type BlockConfig
} from '../../utils/plans/block-durations'
import { dailyRecommendationLocale } from '../../utils/daily-recommendation-i18n'
import { UI_LOCALE_TO_AI_LANGUAGE } from '../../../shared/ui-locale'
import { isGoalDay } from '../../utils/plans/goal-days'
import { eventLastDay } from '../../../shared/event-dates'
import { describeRace, multiDayEventGuidance } from '../../utils/event-schedule'
import { describeGoalTarget } from '../../utils/goal-target'
import { availabilityRepository } from '../../utils/repositories/availabilityRepository'
import { getRampBaseMinutes } from '../../utils/plans/recent-volume'
import {
  findPlannedWorkoutDates,
  refreshStoredFuelingPlans
} from '../../utils/nutrition/refresh-stored-fueling'
import {
  processQueuedRemovals,
  removeGeneratedPlannedWorkouts
} from '../../utils/planned-workout-service'

const initializePlanSchema = z.object({
  goalId: z.string(),
  startDate: z.string(), // YYYY-MM-DD, or an ISO timestamp
  endDate: z.string().datetime().optional(), // ISO string
  durationWeeks: z.number().int().min(1).max(104).optional(), // Set for a plan by length
  volumePreference: z.enum(['LOW', 'MID', 'HIGH']).default('MID'),
  volumeHours: z.number().optional(),
  strategy: z
    .enum(['LINEAR', 'UNDULATING', 'BLOCK', 'POLARIZED', 'REVERSE', 'MAINTENANCE'])
    .default('LINEAR'),
  preferredActivityTypes: z.array(z.string()).default(['Ride']),
  customInstructions: z.string().optional(),
  recoveryRhythm: z.number().int().min(2).max(5).default(4), // 4 = 3:1 ratio, 3 = 2:1 ratio
  startingPhase: z.enum(['BASE', 'BUILD', 'PEAK']).default('BASE')
})

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The weeks of a plan up to `end`. A plan that ends on the goal's event covers that day, even in a
 * week it only starts. Any other end comes from an app that asked for a number of weeks, and lies
 * that many weeks after the start.
 */
function countPlanWeeks(
  start: Date,
  end: Date,
  goal: Parameters<typeof isGoalDay>[1],
  timezone: string
) {
  if (isGoalDay(end, goal, timezone)) {
    const lastDay = parsePlanStartDate(end.toISOString(), timezone)!
    const days = (lastDay.getTime() - start.getTime()) / DAY_MS + 1
    return Math.ceil(days / 7)
  }
  return Math.round((end.getTime() - start.getTime()) / (7 * DAY_MS))
}

export default defineEventHandler(async (event) => {
  const requestedAt = new Date()
  const authUser = await requireAuth(event, ['plan:write'])

  const body = await readBody(event)
  const validation = initializePlanSchema.safeParse(body)

  if (!validation.success) {
    throw createError({ statusCode: 400, message: validation.error.message })
  }

  const {
    goalId,
    startDate,
    endDate,
    durationWeeks,
    volumePreference,
    volumeHours,
    strategy,
    preferredActivityTypes,
    customInstructions,
    recoveryRhythm,
    startingPhase
  } = validation.data
  const userId = authUser.id

  const timezone = await getUserTimezone(userId)
  const start = parsePlanStartDate(startDate, timezone)
  if (!start) throw createError({ statusCode: 400, message: 'Invalid start date.' })

  // 1. Fetch Goal to get target date
  const goal = await prisma.goal.findUnique({
    where: { id: goalId },
    include: { events: { where: { userId } } } // If linked to an event
  })

  // Another user's goal reads the same as a missing one.
  if (!goal || goal.userId !== userId) {
    throw createError({ statusCode: 404, message: 'Goal not found' })
  }

  // Fetch User Profile for Age context
  const user = await prisma.user.findUnique({
    where: { id: userId }
  })
  const age = calculateAge(user?.dob, timezone)

  const locale = dailyRecommendationLocale(user)

  let targetDate = goal.targetDate || goal.eventDate
  if (endDate) targetDate = new Date(endDate)
  else if (durationWeeks) targetDate = addUtcDays(start, durationWeeks * 7)
  if (!targetDate && goal.events.length > 0 && goal.events[0]) {
    targetDate = new Date(eventLastDay(goal.events[0]))
  }

  if (!targetDate) {
    throw createError({ statusCode: 400, message: 'Goal must have a target date' })
  }

  // 2. Calculate Timeline
  const end = new Date(targetDate)
  const totalWeeks = durationWeeks ?? countPlanWeeks(start, end, goal, timezone)

  if (totalWeeks < 4) {
    throw createError({ statusCode: 400, message: 'Plan duration too short (min 4 weeks)' })
  }

  await assertQuotaAllowed(userId, 'plan_structure', AI_FEATURE_QUOTA_MESSAGE, event)

  // 3. AI Structural Decision (Gemini)
  // We ask Gemini to determine the macro-structure details based on the user context.
  const typedRaceDate = goalRaceDate(goal)
  const allEventsContext =
    goal.events.length > 0
      ? goal.events.map((e) => `- ${describeRace(e)}`).join('\n    ')
      : typedRaceDate
        ? `- ${goal.title}: ${formatStoredDay(typedRaceDate, timezone)}`
        : 'No specific events linked (General Fitness Goal).'

  const goalTarget = describeGoalTarget(goal, {
    availability: await availabilityRepository.getFullSchedule(userId)
  })

  const structurePrompt = `
    Design the complete periodization block structure for ${age === null ? 'an athlete of unknown age' : `a ${age}-year-old athlete`}.
    
    Context:
    - Goal: ${goal.title}
    - Goal Type: ${goal.type}${goalTarget && `\n    - ${goalTarget}`}
    - Total Duration Available: ${totalWeeks} weeks
    - Strategy: ${strategy}
    - Current Readiness (Start Phase): ${startingPhase}
    - Recovery Rhythm Preference: ${describeRecoveryRhythm(recoveryRhythm)}

    Scheduled Events:
    ${allEventsContext}
    ${multiDayEventGuidance(goal.events)}

    Custom Instructions: ${customInstructions || 'None'}
    ${HEALTH_SAFETY_RULES}
    When the goal cannot be reached safely in this time, start the rationale with that and keep the blocks for what is safe.

    Task:
    Generate a list of Training Blocks that sum up EXACTLY to ${totalWeeks} weeks.
    
    Rules:
    1. Total Duration MUST be ${totalWeeks} weeks.
    2. If Starting Readiness is 'BUILD', do NOT schedule BASE blocks. Start immediately with BUILD.
    3. If Starting Readiness is 'PEAK', schedule only a short Build/Sharpening phase + Taper.
    4. Align blocks so that "Race" or "Peak" blocks coincide with the A-Priority events if possible.
    5. Block Types: [BASE, BUILD, PEAK, RACE, TRANSITION].
    6. Focus: [AEROBIC_ENDURANCE, SWEET_SPOT, TEMPO, THRESHOLD, VO2_MAX, ANAEROBIC_CAPACITY, RACE_SPECIFIC].
    7. Write the block names and the rationale in ${UI_LOCALE_TO_AI_LANGUAGE[locale]}. Keep the values of type and focus as listed above.
    
    Output a JSON object with a 'rationale' string and a 'blocks' array.
  `

  const aiStructureSchema = {
    type: 'object',
    properties: {
      rationale: { type: 'string', description: 'Explanation of the structure and strategy' },
      blocks: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'e.g. Base 1, Build 2' },
            type: { type: 'string', enum: ['BASE', 'BUILD', 'PEAK', 'RACE', 'TRANSITION'] },
            focus: { type: 'string', description: 'Primary physiological focus' },
            durationWeeks: { type: 'integer', minimum: 1, maximum: 12 }
          },
          required: ['name', 'type', 'focus', 'durationWeeks']
        }
      }
    },
    required: ['rationale', 'blocks']
  }

  let aiStructure: { rationale?: string; blocks?: BlockConfig[] } | null = null
  try {
    aiStructure = await generateStructuredAnalysis<{ rationale?: string; blocks?: BlockConfig[] }>(
      structurePrompt,
      aiStructureSchema,
      'flash',
      {
        userId,
        operation: 'plan_structure',
        entityType: 'goal',
        entityId: goalId
      }
    )
  } catch (e) {
    console.error('Gemini structure generation failed, falling back to algorithmic generation', e)
  }

  // 4. Define Blocks
  const aiBlocks = fitBlocksToWeeks(aiStructure?.blocks || [], totalWeeks)
  const finalBlocksConfig = aiBlocks ?? linearBlocks(totalWeeks, locale, startingPhase)

  // 4.5 Ramp-rate cap (CW-320): base the on-ramp on what the athlete actually
  // trained in the last 4 weeks, so a plan can't jump straight to a multiple
  // of their real load. The cap grows per loading week until it reaches the
  // requested volume; it never raises targets.
  const requestedBaseMinutes = baseWeeklyVolumeMinutes(volumeHours, volumePreference)
  const rampBaseMinutes = await getRampBaseMinutes(userId)
  const today = getUserLocalDate(timezone, requestedAt)
  let loadingWeekOrdinal = 0

  const orderedBlocks = finalBlocksConfig.map((block, index) => ({ ...block, order: index + 1 }))

  // 5. Create Plan Skeleton
  const planData: Prisma.TrainingPlanUncheckedCreateInput = {
    userId,
    goalId,
    startDate: start,
    targetDate: end,
    strategy,
    status: 'DRAFT',
    // Orders the plans by their requests: the structure of an earlier one can take longer.
    createdAt: requestedAt,
    activityTypes: preferredActivityTypes,
    customInstructions: customInstructions,
    recoveryRhythm,
    weeklyVolumeMinutes: requestedBaseMinutes,
    description: aiBlocks
      ? aiStructure?.rationale || 'Generated Training Plan'
      : fallbackDescription(locale),
    blocks: {
      create: finalBlocksConfig.map((blockConfig, index) => {
        const rhythmOffset = rhythmWeeksBefore(orderedBlocks, index + 1)
        // Calculate Start Date for this block
        const blockStartDate = new Date(start)
        let weeksPrior = 0
        for (let i = 0; i < index; i++) {
          weeksPrior += finalBlocksConfig[i]!.durationWeeks
        }
        blockStartDate.setUTCDate(blockStartDate.getUTCDate() + weeksPrior * 7)

        return {
          order: index + 1,
          name: blockConfig.name,
          type: blockConfig.type,
          primaryFocus: blockConfig.focus,
          startDate: blockStartDate,
          durationWeeks: blockConfig.durationWeeks,
          recoveryWeekIndex: recoveryRhythm, // Still use user pref for micro-cycles within the block
          weeks: {
            create: Array.from({ length: blockConfig.durationWeeks }).map((_, i) => {
              const weekStart = new Date(blockStartDate)
              weekStart.setUTCDate(weekStart.getUTCDate() + i * 7)
              const weekEnd = new Date(weekStart)
              weekEnd.setUTCDate(weekEnd.getUTCDate() + 6)

              // Determine recovery week based on rhythm
              // e.g. Rhythm 4 (3:1) -> Weeks 4, 8, 12 are recovery
              // But specifically for Taper/Race blocks, usually the whole thing is recovery/taper logic handled by workout generator
              const isRecovery = isRecoveryWeek(
                rhythmOffset + i + 1,
                recoveryRhythm,
                blockConfig.type
              )
              // Weeks that are over trained nobody, so they are no steps of the ramp.
              if (!isRecovery && weekEnd >= today) loadingWeekOrdinal++

              const targets = calculateWeekTargets({
                blockType: blockConfig.type,
                weekNumber: i + 1,
                blockDurationWeeks: blockConfig.durationWeeks,
                isRecovery,
                baseVolumeMinutes: requestedBaseMinutes,
                rampBaseMinutes,
                loadingWeekOrdinal: Math.max(1, loadingWeekOrdinal)
              })

              return {
                weekNumber: i + 1,
                startDate: weekStart,
                endDate: weekEnd,
                isRecovery,
                ...targets
              }
            })
          }
        }
      })
    }
  }

  // The new plan takes the place of the athlete's earlier drafts. Their generated workouts go
  // with them, because deleting the weeks would only detach those.
  const draftPlans = { userId, status: 'DRAFT', isTemplate: false }
  const removedDates = await findPlannedWorkoutDates({
    userId,
    trainingWeek: { block: { plan: draftPlans } },
    managedBy: { not: 'USER' }
  })
  const { plan, queuedRemovals } = await prisma.$transaction(
    async (tx) => {
      // Requests of the same athlete take turns here.
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`
      const newerPlan = await tx.trainingPlan.findFirst({
        where: { userId, isTemplate: false, createdAt: { gt: requestedAt } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, status: true }
      })
      if (newerPlan) {
        throw createError({
          statusCode: 409,
          message: 'A newer plan was created in the meantime.',
          data: { newerPlanId: newerPlan.id, newerPlanStatus: newerPlan.status }
        })
      }

      // A draft that is being activated right now is no longer one once its row is free.
      const drafts = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "TrainingPlan"
        WHERE "userId" = ${userId} AND "status" = 'DRAFT' AND "isTemplate" = false
        FOR UPDATE`
      const draftIds = drafts.map((draft) => draft.id)
      const weeks = await tx.trainingWeek.findMany({
        where: { block: { trainingPlanId: { in: draftIds } } },
        select: { id: true }
      })
      const queued = await removeGeneratedPlannedWorkouts(
        tx,
        userId,
        weeks.map((week) => week.id)
      )
      await tx.trainingPlan.deleteMany({ where: { id: { in: draftIds } } })

      const created = await trainingPlanRepository.create(
        planData,
        { blocks: { include: { weeks: true } } },
        tx
      )
      return { plan: created, queuedRemovals: queued }
    },
    { maxWait: 10_000, timeout: 60_000 }
  )
  await processQueuedRemovals(queuedRemovals)
  await refreshStoredFuelingPlans(userId, removedDates, 'PlanInitialize')

  return {
    success: true,
    planId: plan.id,
    plan
  }
})
