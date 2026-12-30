import { z } from 'zod'
import type { H3Event } from 'h3'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../../utils/db'
import { publishActivityEvent } from '../../../utils/activity-realtime'
import { trainingPlanRepository } from '../../../utils/repositories/trainingPlanRepository'
import { trainingBlockRepository } from '../../../utils/repositories/trainingBlockRepository'
import { plannedWorkoutRepository } from '../../../utils/repositories/plannedWorkoutRepository'
import { requireAuth } from '../../../utils/auth-guard'
import { getActingCoachId } from '../../../utils/library-access'
import { dispatchTask } from '../../../utils/task-dispatcher'
import { getDefaultWorkoutStartTime } from '../../../utils/default-start-time'
import {
  BOOKED_WORKOUT_FIELDS,
  createStartTimePicker,
  hasStartTimes,
  withNeighbourDays
} from '../../../utils/start-time-slots'
import { availabilityRepository } from '../../../utils/repositories/availabilityRepository'
import { getUserTimezone, getUserLocalDate, getStartOfDayUTC } from '../../../utils/date'
import { sportSettingsRepository } from '../../../utils/repositories/sportSettingsRepository'
import {
  buildTemplateStructureWriteData,
  sourceRating,
  scheduledStructure
} from '../../../utils/canonical-planned-workout-write'
import {
  copiedEnteredLoad,
  enteredLoadMark,
  isHandSetLoad,
  markHandSetLoad
} from '../../../utils/template-load'
import { withIndoorFtp } from '../../../../shared/indoor-ftp'
import { toPrismaNullableJsonValue } from '../../../utils/prisma-json'
import { checkQuota } from '../../../utils/quotas/engine'
import {
  blockJobOptions,
  findActiveBlockJob,
  getBlockAllowance,
  type BlockAllowance
} from '../../../utils/plans/activation-allowance'
import { addUtcDays } from '../../../utils/plans/insert-weeks'
import { parsePlanStartDate } from '../../../utils/plans/start-date'
import { findDaysToClear, findEndedPlans, type DayRange } from '../../../utils/plans/replaced-plans'
import { beingAdjustedWhere } from '../../../utils/structure-generation-run'
import { findFirstOpenBlockIndex } from '../../../utils/plans/open-block'
import { calculateWeekTargets } from '../../../utils/plans/week-targets'
import { isRestWeek } from '../../../../shared/rest-week'
import { isPlannedNote } from '../../../../shared/planned-note'
import { planSportsOf } from '../../../../shared/plan-sports'
import {
  assertTemplateHasWorkouts,
  type TemplateContent
} from '../../../utils/plans/template-content'
import { templateWeekday, templateWorkoutDate } from '../../../utils/plans/template-dates'
import {
  clearFuturePlanWorkouts,
  processQueuedRemovals
} from '../../../utils/planned-workout-service'
import {
  findPlannedWorkoutDates,
  refreshStoredFuelingPlans
} from '../../../utils/nutrition/refresh-stored-fueling'
import { findStoredFuelingDays } from '../../../utils/nutrition/stored-fueling-days'
import { scheduledDurationSec } from '../../../utils/scheduled-duration'

type Activation = {
  success: boolean
  message?: string
  planId?: string
  jobId?: string
  jobIds?: string[]
  blockJobs?: Array<{ blockId: string; jobId: string }>
  failedBlockIds?: string[]
}

const activate = async (event: H3Event): Promise<Activation> => {
  const authUser = await requireAuth(event, ['plan:write'])

  const planId = getRouterParam(event, 'id')
  const userId = authUser.id

  if (!planId) throw createError({ statusCode: 400, message: 'Plan ID required' })

  const loadPlan = (ownerId: string) =>
    trainingPlanRepository.getById(planId, ownerId, {
      include: {
        blocks: {
          orderBy: { order: 'asc' },
          include: {
            weeks: {
              orderBy: { weekNumber: 'asc' },
              include: {
                workouts: true
              }
            }
          }
        }
      }
    })
  let plan = await loadPlan(userId)
  if (!plan) {
    // Acting as an athlete, a coach starts their own templates for them.
    const coachId = getActingCoachId(event.context?.session?.user)
    const coachPlan = coachId ? await loadPlan(coachId) : null
    if (coachPlan?.isTemplate) plan = { ...coachPlan, goalId: null, targetDate: null }
  }

  if (!plan) {
    throw createError({ statusCode: 404, message: 'Plan not found' })
  }

  // Repeating the activation of an active plan is fine; an ended draft stays as it is.
  const answerForNonDraft = (status?: string) => {
    const message = 'Plan is already active or archived'
    if (status === 'ACTIVE') return { success: true, message }
    throw createError({
      statusCode: 409,
      message
    })
  }
  // An activation can stop after the plan became active. Repeating it does what is still missing.
  const isResumed = plan.status === 'ACTIVE' && !plan.isTemplate
  if (plan.status !== 'DRAFT' && !plan.isTemplate && !isResumed) {
    return answerForNonDraft(plan.status)
  }

  if (plan.isTemplate) assertTemplateHasWorkouts(plan as unknown as TemplateContent)

  const body = await readBody(event).catch(() => ({}))
  const timezone = await getUserTimezone(userId)

  // The jobs generate a draft from its stored dates, so without another start it keeps its own.
  const storedStart = plan.isTemplate ? null : (plan.startDate ?? plan.blocks[0]?.startDate)
  const storedStartDay = storedStart && parsePlanStartDate(storedStart.toISOString(), timezone)

  let startDate: Date
  if (isResumed && storedStartDay) {
    startDate = storedStartDay
  } else if (body?.startDate !== undefined && body.startDate !== null) {
    const parsed = parsePlanStartDate(body.startDate, timezone)
    if (!parsed) throw createError({ statusCode: 400, message: 'Invalid start date.' })
    startDate = parsed
  } else {
    startDate = storedStartDay ?? getUserLocalDate(timezone)
  }

  const today = getUserLocalDate(timezone)
  const totalWeeks = plan.blocks.reduce((sum, block) => sum + block.durationWeeks, 0)
  // Nothing could be trained in it, and it would still replace the current plan.
  if (!isResumed && totalWeeks > 0 && addUtcDays(startDate, totalWeeks * 7 - 1) < today) {
    throw createError({
      statusCode: 400,
      message: 'This plan would already be over. Choose a later start date.'
    })
  }

  // The wizard asks for them after the draft was made.
  const instructions = z.string().max(5000).nullish().safeParse(body?.customInstructions)
  if (!instructions.success) {
    throw createError({ statusCode: 400, message: 'Invalid custom instructions.' })
  }
  const customInstructions = instructions.data ?? undefined

  // Becomes the id of the plan made from a template, so that a repeated request finds that plan.
  const activationId = z.uuid().nullish().safeParse(body?.activationId)
  if (!activationId.success) {
    throw createError({ statusCode: 400, message: 'Invalid activation ID.' })
  }

  const anchorWorkoutIds = body?.anchorWorkoutIds || []
  if (body?.anchorWorkoutIds) {
    await plannedWorkoutRepository.assertOwned(userId, anchorWorkoutIds)
  }

  // Older clients send only the chosen sessions, so every other one counts as left out.
  const omitted = z.array(z.string()).optional().safeParse(body?.leftOutWorkoutIds)
  if (!omitted.success) {
    throw createError({ statusCode: 400, message: 'Invalid left-out workouts.' })
  }
  const omittedWorkoutIds = omitted.data

  const weekIds = plan.blocks.flatMap((block) =>
    'weeks' in block ? block.weeks.map((week) => week.id) : []
  )
  // A week generated as a preview of this draft has already used the allowance for it.
  const isPrepaid =
    !plan.isTemplate &&
    Boolean(
      await prisma.llmUsage.findFirst({
        where: {
          userId,
          operation: 'weekly_plan_generation',
          entityType: 'WeeklyTrainingPlan',
          entityId: { in: weekIds },
          success: true,
          counted: true
        },
        select: { id: true }
      })
    )

  // The blocks that a resumed activation still owes their workouts. Weeks with generated workouts and
  // no explanation were copied from a template, whose activation generates nothing.
  const owedBlocks = new Map<string, BlockAllowance>()
  let isTemplateCopy = false
  if (isResumed) {
    const blocks = plan.blocks.map((block) => ({
      ...block,
      weeks: 'weeks' in block ? block.weeks : [],
      plan: { status: 'ACTIVE' }
    }))
    isTemplateCopy = blocks.some(({ weeks }) =>
      weeks.some(
        (week) => !week.explanation && week.workouts.some(({ managedBy }) => managedBy !== 'USER')
      )
    )
    for (const block of isTemplateCopy ? [] : blocks) {
      const allowance = await getBlockAllowance(block, userId)
      if (allowance !== 'own') owedBlocks.set(block.id, allowance)
    }
  }
  const needsAllowance = isResumed
    ? [...owedBlocks.values()].includes('shared')
    : plan.blocks.length > 0 && !isPrepaid

  // Activating a draft generates its blocks, so refuse before anything changes.
  if (!plan.isTemplate && needsAllowance) {
    try {
      await checkQuota(userId, 'weekly_plan_generation')
    } catch (error: any) {
      if (error.statusCode !== 429) throw error
      throw createError({ statusCode: 429, message: error.message, data: error.data })
    }
  }

  // The new plan can start in the past. What the old ones held before today stays.
  const clearFrom = startDate > today ? startDate : today
  // Archive the other active plans. Overlapping activations take turns, so the last one archives
  // the plans of the others, and a plan that was archived meanwhile archives nothing.
  // Returns every ended plan with days from the new start on: a plan replaced earlier kept its
  // sessions up to the start of its replacement.
  const lockUserPlans = (tx: Prisma.TransactionClient) =>
    tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`
  const archiveOtherPlans = async (activePlanId: string, tx: Prisma.TransactionClient) => {
    const activePlans = await trainingPlanRepository.list(userId, { status: 'ACTIVE' }, tx)
    if (!activePlans.some((p) => p.id === activePlanId)) return []

    await trainingPlanRepository.archiveAllExcept(userId, activePlanId, tx)
    return findEndedPlans(tx, userId, clearFrom)
  }
  const cleanupArchivedPlans = async (
    planIds: string[],
    tx: Prisma.TransactionClient,
    ranges: DayRange[] = [{ from: clearFrom }]
  ) => {
    let queued = 0
    for (const id of planIds) {
      for (const { from, to } of ranges) {
        const cleared = to
          ? await clearFuturePlanWorkouts(tx, userId, id, from, to)
          : await clearFuturePlanWorkouts(tx, userId, id, from)
        queued += cleared.queuedRemovals
      }
    }
    return queued
  }
  // Days that lose a session and get no new one keep their old fueling targets otherwise.
  const findClearedDates = () =>
    findPlannedWorkoutDates({
      userId,
      trainingWeek: { block: { plan: { userId, isTemplate: false, id: { not: planId } } } },
      managedBy: { not: 'USER' },
      date: { gte: clearFrom }
    })

  // 2. Handle Template vs Draft
  if (plan.isTemplate) {
    const handSetLoads = new Set<object>()
    const settingsByType = new Map<string, any>()
    for (const block of plan.blocks) {
      const blockWeeks = 'weeks' in block && Array.isArray(block.weeks) ? block.weeks : []
      for (const week of blockWeeks) {
        for (const workout of week.workouts) {
          const type = workout.type || 'Ride'
          if (
            workout.structuredWorkout &&
            (await isHandSetLoad(
              workout.tss,
              workout.workIntensity,
              workout.structuredWorkout,
              type,
              [plan.userId, userId],
              workout.durationSec
            ))
          ) {
            handSetLoads.add(workout)
          }
          if (!settingsByType.has(type)) {
            settingsByType.set(type, await sportSettingsRepository.getForActivityType(userId, type))
          }
        }
      }
    }

    const scheduledFields = (workout: any) => {
      if (!workout.structuredWorkout) {
        const enteredLoad = copiedEnteredLoad(workout)
        return {
          rawJson: enteredLoad === undefined ? undefined : enteredLoadMark(enteredLoad),
          durationSec: workout.durationSec,
          distanceMeters: workout.distanceMeters,
          tss: workout.tss,
          workIntensity: workout.workIntensity
        }
      }
      const sportSettings = settingsByType.get(workout.type || 'Ride') || {}
      const structure = scheduledStructure(
        workout.structuredWorkout,
        withIndoorFtp(sportSettings, workout.type)
      )
      const { data } = buildTemplateStructureWriteData({
        sourceRating: sourceRating(workout),
        structure,
        sportSettings,
        preservePlannedDuration: scheduledDurationSec({
          saved: workout.structuredWorkout,
          scheduled: structure,
          durationSec: workout.durationSec,
          sportSettings,
          workoutType: workout.type
        }),
        syncStatus: 'LOCAL_ONLY',
        workoutType: workout.type
      })
      const load = handSetLoads.has(workout) ? workout.tss : null
      return {
        ...data,
        distanceMeters: data.distanceMeters ?? workout.distanceMeters,
        // A TSS the coach entered stands over the structure's estimate, also a zero.
        tss: load ?? data.tss ?? workout.tss,
        // Only the mark tells that the load was chosen, when the steps are edited later.
        ...(load !== null && { structuredWorkout: markHandSetLoad(data.structuredWorkout, true) })
      }
    }

    // A session can take longer than in the template, so its time is booked with these fields too.
    const loadFieldsByWorkout = new Map<object, ReturnType<typeof scheduledFields>>()
    const templateLoadFields = (workout: any) => {
      const fields = loadFieldsByWorkout.get(workout) ?? scheduledFields(workout)
      loadFieldsByWorkout.set(workout, fields)
      return fields
    }

    const defaultStartTime = await getDefaultWorkoutStartTime(userId)
    const availability = await availabilityRepository.getFullSchedule(userId)
    // What is on the calendar without the replaced plan stays there, and so do the sessions of that
    // plan before the new start: one can run past midnight. One that is being adjusted stays too.
    const ownWorkouts = hasStartTimes(availability, defaultStartTime)
      ? await prisma.plannedWorkout.findMany({
          where: {
            userId,
            date: { gte: withNeighbourDays(startDate, startDate).gte },
            OR: [
              { managedBy: 'USER' },
              { trainingWeekId: null },
              { date: { lt: clearFrom } },
              beingAdjustedWhere()
            ]
          },
          select: BOOKED_WORKOUT_FIELDS
        })
      : []

    // A coach can leave the targets of a week at 0. With workouts in it, that is no week off.
    const templateWeekTargets = (week: any, block: any) => {
      const { volumeTargetMinutes, tssTarget } = week
      const sessions = week.workouts.filter(
        (workout: any) => workout.type !== 'Rest' && !isPlannedNote(workout)
      )
      if (!isRestWeek(week) || sessions.length === 0) return { volumeTargetMinutes, tssTarget }

      const loads = sessions.map(templateLoadFields)
      const sum = (field: string) =>
        Math.round(loads.reduce((total: number, load: any) => total + (load[field] || 0), 0))
      const targets = {
        volumeTargetMinutes: Math.round(sum('durationSec') / 60),
        tssTarget: sum('tss')
      }
      return isRestWeek(targets)
        ? calculateWeekTargets({
            blockType: block.type,
            weekNumber: week.weekNumber,
            blockDurationWeeks: block.durationWeeks,
            isRecovery: Boolean(week.isRecovery)
          })
        : targets
    }

    // Templates made in the library name no sports, but their sessions do.
    const activityTypes = planSportsOf(plan.activityTypes)
      ? plan.activityTypes
      : planSportsOf(
          plan.blocks.flatMap((block: any) =>
            (block.weeks ?? []).flatMap((week: any) =>
              week.workouts.filter((w: any) => !isPlannedNote(w)).map((w: any) => w.type)
            )
          )
        )

    const blockStartOf = (block: any) => {
      const weeksBefore = plan.blocks
        .filter((other) => other.order < block.order)
        .reduce((total, other) => total + other.durationWeeks, 0)
      return addUtcDays(startDate, weeksBefore * 7)
    }
    const weekStartOf = (block: any, week: any) =>
      addUtcDays(blockStartOf(block), (week.weekNumber - 1) * 7)
    // The template's own times are taken; the other workouts go around them. The weeks share one
    // picker, because the last session of a week can run into the first day of the next.
    const pickStartTime = createStartTimePicker({
      availability,
      defaultStartTime,
      timezone,
      booked: [
        ...ownWorkouts,
        ...plan.blocks.flatMap((block: any) =>
          block.weeks.flatMap((week: any) =>
            week.workouts.map((workout: any) => ({
              date: templateWorkoutDate(weekStartOf(block, week), templateWeekday(workout)),
              startTime: workout.startTime,
              durationSec: templateLoadFields(workout).durationSec,
              type: workout.type,
              category: workout.category
            }))
          )
        )
      ]
    })

    // Clone the template into a new ACTIVE plan
    const newPlanData: Prisma.TrainingPlanUncheckedCreateInput = {
      ...(activationId.data ? { id: activationId.data } : {}),
      userId,
      goalId: plan.goalId,
      name: plan.name ? `${plan.name} (Active)` : 'New Plan from Template',
      description: plan.description,
      ...(plan.userId === userId && {
        coachNotes: plan.coachNotes,
        athleteNotes: plan.athleteNotes
      }),
      difficulty: plan.difficulty,
      strategy: plan.strategy,
      recoveryRhythm: plan.recoveryRhythm,
      activityTypes: toPrismaNullableJsonValue(activityTypes),
      status: 'ACTIVE',
      startDate: startDate,
      targetDate: plan.targetDate,
      blocks: {
        create: plan.blocks.map((block: any) => {
          return {
            order: block.order,
            name: block.name,
            type: block.type,
            primaryFocus: block.primaryFocus,
            startDate: blockStartOf(block),
            durationWeeks: block.durationWeeks,
            recoveryWeekIndex: block.recoveryWeekIndex,
            weeks: {
              create: block.weeks.map((week: any) => {
                const weekStartDate = weekStartOf(block, week)
                const weekEndDate = addUtcDays(weekStartDate, 6)

                return {
                  weekNumber: week.weekNumber,
                  startDate: weekStartDate,
                  endDate: weekEndDate,
                  ...templateWeekTargets(week, block),
                  isRecovery: week.isRecovery,
                  focus: week.focus,
                  workouts: {
                    create: week.workouts.map((workout: any) => {
                      const loadFields = templateLoadFields(workout)
                      const weekday = templateWeekday(workout)

                      return {
                        userId,
                        externalId: `plan_${Math.random().toString(36).substr(2, 9)}`,
                        date: templateWorkoutDate(weekStartDate, weekday),
                        startTime: pickStartTime(
                          templateWorkoutDate(weekStartDate, weekday),
                          isPlannedNote(workout) ? 'Note' : workout.type,
                          loadFields.durationSec,
                          workout.startTime
                        ),
                        dayIndex: weekday,
                        weekIndex: workout.weekIndex,
                        title: workout.title,
                        description: workout.description,
                        type: workout.type,
                        category: workout.category,
                        ...loadFields,
                        fuelingStrategy: workout.fuelingStrategy,
                        syncStatus: 'LOCAL_ONLY',
                        completionStatus: 'PENDING',
                        managedBy: 'COACH_WATTS'
                      }
                    })
                  }
                }
              })
            }
          }
        })
      }
    }

    const clearedDates = await findClearedDates()
    // The clone and the archiving succeed or fail together.
    const { newPlan, queuedRemovals, isRepeated } = await prisma.$transaction(
      async (tx) => {
        await lockUserPlans(tx)
        const earlier =
          activationId.data &&
          (await tx.trainingPlan.findUnique({
            where: { id: activationId.data },
            select: { id: true, userId: true, isTemplate: true, status: true }
          }))
        if (earlier) {
          if (earlier.userId !== userId || earlier.isTemplate) {
            throw createError({ statusCode: 409, message: 'This activation ID is already in use.' })
          }
          // It ended meanwhile, so no plan would be running after an answer of success.
          if (earlier.status !== 'ACTIVE') answerForNonDraft(earlier.status)
          return { newPlan: earlier, queuedRemovals: 0, isRepeated: true }
        }
        const created = await trainingPlanRepository.create(newPlanData, undefined, tx)
        return {
          newPlan: created,
          isRepeated: false,
          queuedRemovals: await cleanupArchivedPlans(await archiveOtherPlans(created.id, tx), tx)
        }
      },
      { maxWait: 10_000, timeout: 60_000 }
    )

    await publishActivityEvent(userId, {
      scope: 'calendar',
      entityType: 'bulk',
      reason: 'bulk_changed'
    })
    await processQueuedRemovals(queuedRemovals)
    const plannedDates = await findPlannedWorkoutDates({
      userId,
      trainingWeek: { block: { plan: { id: newPlan.id } } }
    })
    // The first request may have stopped before it refreshed the days it cleared.
    const replacedDates = isRepeated ? await findStoredFuelingDays(userId, clearFrom) : clearedDates
    await refreshStoredFuelingPlans(userId, [...replacedDates, ...plannedDates], 'PlanActivate')

    return { success: true, planId: newPlan.id }
  }

  // 3. Activate existing DRAFT Plan
  // The jobs generate each block from its own start date, so the blocks move with the plan.
  let shiftDays = 0
  let activatedAt: Date | null = null
  if (isResumed) {
    if (!(await trainingPlanRepository.resumeActivation(planId, userId))) {
      throw createError({
        statusCode: 409,
        message: 'The plan has changed in the meantime. Please try again.'
      })
    }
  } else {
    if (body?.startDate && storedStartDay) {
      shiftDays = Math.round((startDate.getTime() - storedStartDay.getTime()) / 86400000)
    }
    activatedAt = await trainingPlanRepository.activateDraft(planId, userId, {
      ...(body?.startDate ? { startDate } : {}),
      ...(shiftDays ? { shiftDays } : {}),
      // The generation jobs read them from the plan.
      ...(customInstructions === undefined ? {} : { customInstructions })
    })
    if (!activatedAt) {
      const current = await trainingPlanRepository.getById(planId, userId)
      // Another request activated it. This one takes the activation over, so that a failure of that
      // request can't turn the plan back into a draft after this one has reported success.
      if (current?.status === 'ACTIVE') return activate(event)
      return answerForNonDraft(current?.status)
    }
  }

  // 4. Trigger generation only after final activation/confirmation.
  const requestedAt = new Date().toISOString()
  const firstOpenBlock = findFirstOpenBlockIndex(
    plan.blocks.map(({ startDate: blockStart, durationWeeks }) => ({
      startDate: addUtcDays(new Date(blockStart), shiftDays),
      durationWeeks
    })),
    today
  )
  const quotaOptions = (index: number) => {
    const block = plan.blocks[index]!
    if (!isResumed) {
      return {
        // One activation takes one unit of the allowance, however many blocks it has. Workers of
        // the previous release take it with the first block.
        countsTowardQuota: index === 0 && !isPrepaid,
        ...(isPrepaid ? {} : { sharesUnitSince: requestedAt })
      }
    }
    return owedBlocks.get(block.id) === 'covered'
      ? { countsTowardQuota: false }
      : { sharesUnitSince: block.createdAt.toISOString() }
  }
  // The generation plans around every open session of the athlete, except those they left out here.
  let leftOutWorkoutIds: string[] = []
  const dispatchBlock = (index: number) =>
    dispatchTask(
      'generate-training-block',
      {
        userId,
        blockId: plan.blocks[index]!.id,
        // The open ones are unlinked below; each block links those inside its own weeks.
        anchorWorkoutIds,
        ...(leftOutWorkoutIds.length > 0 && { leftOutWorkoutIds }),
        // Only generate detailed intervals for the first week that still has days to train.
        triggerStructureForWeekNumber: index === firstOpenBlock ? 1 : undefined,
        ...quotaOptions(index),
        requestedAt
      },
      {
        ...blockJobOptions(userId, plan.blocks[index]!.id),
        // A repeated request can arrive while the first one still queues the blocks.
        idempotencyKey: `activate-block:${plan.blocks[index]!.id}`,
        idempotencyKeyTTL: '10s'
      }
    )

  // One job per block, in their order. A block that could not be queued has none.
  const blockJobs: Array<{ blockId: string; jobId: string }> = []
  const queueBlock = async (index: number) => {
    const blockId = plan.blocks[index]!.id
    const running = isResumed ? await findActiveBlockJob(userId, blockId) : null
    const { id: jobId } = running ?? (await dispatchBlock(index))
    blockJobs.push({ blockId, jobId })
  }
  const failedBlockIds: string[] = []
  const [firstIndex, ...laterIndexes] = plan.blocks.flatMap((block, index) =>
    !isResumed || owedBlocks.has(block.id) ? [index] : []
  )
  let anchorLinks: Array<{ id: string; trainingWeekId: string | null }> = []
  const anchorWhere: Prisma.PlannedWorkoutWhereInput = {
    id: { in: anchorWorkoutIds },
    userId,
    // The blocks take over none of the past days, which stay in the history of their own plan.
    date: { gte: today },
    ...(isResumed && { trainingWeek: { block: { trainingPlanId: { not: planId } } } })
  }
  try {
    // Unlink anchored workouts. A resumed activation can have linked some to their new weeks.
    if (anchorWorkoutIds.length > 0) {
      anchorLinks = await prisma.plannedWorkout.findMany({
        where: anchorWhere,
        select: { id: true, trainingWeekId: true }
      })
      await prisma.plannedWorkout.updateMany({
        where: anchorWhere,
        data: { trainingWeekId: null }
      })
    }

    if (body?.anchorWorkoutIds) {
      const leftOut = await prisma.plannedWorkout.findMany({
        where: {
          userId,
          managedBy: 'USER',
          date: { gte: today },
          id: {
            notIn: anchorWorkoutIds,
            ...(omittedWorkoutIds && { in: omittedWorkoutIds })
          }
        },
        select: { id: true }
      })
      leftOutWorkoutIds = leftOut.map(({ id }) => id)
    }

    if (firstIndex !== undefined) await queueBlock(firstIndex)
  } catch (error) {
    // Nothing is queued: leave the draft as it was, and the current plan in place. A resumed plan can
    // have generated blocks, so it stays active and the request can be sent again. The same goes for
    // one that another request has resumed meanwhile, which then also needs the anchors unlinked.
    if (
      activatedAt &&
      !(await trainingPlanRepository.revertToDraft(
        planId,
        userId,
        plan.startDate,
        shiftDays,
        activatedAt,
        // Only what this request replaced
        ...(customInstructions === undefined ? [] : [plan.customInstructions])
      ))
    ) {
      throw error
    }
    for (const link of anchorLinks) {
      await prisma.plannedWorkout.updateMany({
        where: { id: link.id, userId },
        data: { trainingWeekId: link.trainingWeekId }
      })
    }
    throw error
  }

  for (const i of laterIndexes) {
    try {
      await queueBlock(i)
    } catch (error) {
      // The plan is under way; this block can be generated from the plan page.
      failedBlockIds.push(plan.blocks[i]!.id)
      console.error(`Failed to queue generation for block ${plan.blocks[i]!.id}:`, error)
    }
  }

  // The new plan is under way, so a failure here must not report the activation as failed.
  try {
    const clearedDates = await findClearedDates()
    const archivedIds = await prisma.$transaction(
      async (tx) => {
        await lockUserPlans(tx)
        return archiveOtherPlans(planId, tx)
      },
      { maxWait: 10_000, timeout: 60_000 }
    )
    if (archivedIds.length > 0) {
      const queued = await prisma.$transaction(
        async (tx) => {
          await lockUserPlans(tx)
          // The other days are cleared when the generation of their block is saved.
          const ranges = isTemplateCopy ? undefined : await findDaysToClear(tx, planId, clearFrom)
          return cleanupArchivedPlans(archivedIds, tx, ranges)
        },
        { maxWait: 10_000, timeout: 60_000 }
      )
      await publishActivityEvent(userId, {
        scope: 'calendar',
        entityType: 'bulk',
        reason: 'bulk_changed'
      })
      await processQueuedRemovals(queued)
    }
    const replacedDates = isResumed ? await findStoredFuelingDays(userId, clearFrom) : []
    await refreshStoredFuelingPlans(userId, [...clearedDates, ...replacedDates], 'PlanActivate')
  } catch (error) {
    console.error(`Failed to archive the previous plans of plan ${planId}:`, error)
  }

  const jobIds = blockJobs.map((job) => job.jobId)
  return {
    success: true,
    ...(jobIds.length > 0 ? { jobId: jobIds[0], jobIds } : {}),
    blockJobs,
    failedBlockIds
  }
}

export default defineEventHandler(activate)
