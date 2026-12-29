import type { Prisma } from '@prisma/client'
import { getServerSession } from '../../../../utils/session'
import { prisma } from '../../../../utils/db'
import {
  getLibraryAccessContext,
  getReadableLibraryOwnerIds
} from '../../../../utils/library-access'
import { planRevision, readPlanRevision } from '../../../../utils/plans/plan-revision'
import {
  type AdjustedWeeks,
  assignStoredIds,
  findSaveAnswer,
  isCompletedInPlan,
  isPlanAlreadySaved,
  isPersistedId,
  rememberSave,
  removesStoredItems,
  requestFingerprint,
  weeksWithOtherStatus,
  withLeftOutWorkouts,
  withStableIds
} from '../../../../utils/plans/architect-save'
import {
  architectWorkoutWrite,
  athletesLibrarySession,
  changedSessionFields,
  changesPublishedEvent
} from '../../../../utils/plans/architect-workout'
import { resumeArchitectFollowUp } from '../../../../utils/plans/architect-follow-up'
import {
  planWeekday,
  templateWeekday,
  templateWorkoutDate
} from '../../../../utils/plans/template-dates'
import { z } from 'zod/v3'
import { adaptStructuredWorkout } from '../../../../../shared/structured-workout-contract'
import { reopenIfSkipped } from '../../../../utils/planned-workout-move'
import { hasNoDuration } from '../../../../utils/planned-workout-kind'
import { normalizeStartTime } from '../../../../utils/planned-start-time'
import { restartStructureGeneration } from '../../../../utils/planned-workout-structure-trigger'
import {
  findActiveStructureGenerationRun,
  markRunForRestart,
  supersedeActiveStructureGenerationRuns
} from '../../../../utils/structure-generation-run'
import { hasRenderableStructure } from '../../../../utils/structured-workout-persistence'
import {
  discardAdherenceRecords,
  discardReplannedAdherence,
  isReplanned,
  markAnalysesOfReplanned
} from '../../../../utils/outdated-adherence'
import { countLibrarySessionUses, type LibraryUser } from '../../../../utils/library-usage'
import { sportSettingsRepository } from '../../../../utils/repositories/sportSettingsRepository'
import {
  endGeneratedWeeks,
  isOtherSport,
  markMovedPlannedWorkouts,
  queueMovedPlannedWorkouts,
  processQueuedRemovals,
  removeGeneratedPlannedWorkouts,
  resumeHeldPublications
} from '../../../../utils/planned-workout-service'
import { athleteTakeoverFields } from '../../../../utils/planned-workout-takeover'
import { isHeldBySkip, PUBLISHED_EVENT_TARGETS } from '../../../../utils/published-event'
import { NO_GENERATION_SETTINGS } from '../../../../utils/planned-workout-structure-sync'
import { applyArchitectRhythm } from '../../../../utils/plans/architect-rhythm'
import { isRestWeek } from '../../../../../shared/rest-week'
import { isMovedToOtherSport } from '../../../../../shared/workout-support-matrix'
import { refreshStoredFuelingPlans } from '../../../../utils/nutrition/refresh-stored-fueling'
import {
  COMPLETION_FIELDS,
  deletePlannedWorkoutsAndQueueRemovals
} from '../../../../utils/published-event-removal'
import { getUserLocalDate, getUserTimezone } from '../../../../utils/date'
import { relinkPlanWorkouts } from '../../../../utils/plan-logic'
import { findLastGoalDay, isGoalDay, type GoalDates } from '../../../../utils/plans/goal-days'
import { assertPlanEditable } from '../../../../utils/plans/ended-plan'
import { addUtcDays, laterDay, placePlanWeeks } from '../../../../utils/plans/insert-weeks'
import { clearEndedPlans } from '../../../../utils/plans/replaced-plans'
import { findRaceIds, isAthleteRace } from '../../../../utils/planned-sessions'
import { lockUser } from '../../../../utils/user-lock'

const architectPatchSchema = z.object({
  // Of the plan as the editor loaded it. Pages opened before a release leave it out; they cannot
  // remove blocks, weeks or workouts.
  revision: z.string().optional(),
  // Set by editors that send null for a session without a load. From others a 0 can mean that.
  sendsNullLoads: z.boolean().optional(),
  // The workouts that the athlete removed one by one, and those that a confirmed question was
  // about: open generated ones of a removed block or a week off. Pages opened before a release
  // leave them out; they cannot remove anything from a plan on the calendar.
  removedWorkoutIds: z.array(z.string()).optional(),
  removedGeneratedIds: z.array(z.string()).optional(),
  name: z.string().optional(),
  description: z.string().nullable().optional(),
  coachNotes: z.string().optional(),
  athleteNotes: z.string().optional(),
  difficulty: z.number().int().min(1).max(10).optional(),
  strategy: z.string().optional(),
  recoveryRhythm: z.number().int().min(1).optional(),
  isPublic: z.boolean().optional(),
  blocks: z.array(
    z.object({
      id: z.string().optional(),
      name: z.string(),
      type: z.string(),
      primaryFocus: z.string(),
      durationWeeks: z.number().int(),
      order: z.number().int(),
      weeks: z.array(
        z.object({
          id: z.string().optional(),
          weekNumber: z.number().int(),
          volumeTargetMinutes: z.number().int(),
          tssTarget: z.number().int(),
          // Used for new weeks only; the editor cannot change it
          isRecovery: z.boolean().optional(),
          focus: z.string().nullable().optional(),
          focusKey: z.string().nullable().optional(),
          focusLabel: z.string().nullable().optional(),
          workouts: z.array(
            z.object({
              id: z.string().optional(),
              dayIndex: z.number(),
              weekIndex: z.number(),
              title: z.string(),
              description: z.string().nullable().optional(),
              type: z.string().nullable(),
              durationSec: z.number().nullable(),
              tss: z.number().nullable(),
              category: z.string().nullable(),
              // Distance, intensity: used for new workouts only, as copies bring them along
              distanceMeters: z.number().nullable().optional(),
              workIntensity: z.number().nullable().optional(),
              structuredWorkout: z.any().nullable(),
              startTime: z.string().nullable().optional(),
              fuelingStrategy: z.string().nullable().optional(),
              libraryTemplateId: z.string().optional()
            })
          )
        })
      )
    })
  )
})

const planChangedError = () =>
  createError({
    statusCode: 409,
    message:
      'This plan was changed in the meantime. Your entries are still here, but not saved. Note down what you need, reload the page and make your change again.'
  })

/** Rejects ids of other plans, and items that are listed twice, before anything is changed. */
function assertOwnIds(plan: any, blocks: ReturnType<typeof assignStoredIds>['blocks']) {
  const weeks: any[] = plan.blocks.flatMap((block: any) => block.weeks)
  const ids = (rows: any[]) => new Set<string>(rows.map((row) => row.id))
  const owned = {
    Block: ids(plan.blocks),
    Week: ids(weeks),
    Workout: ids(weeks.flatMap((week) => week.workouts))
  }
  const seen = new Set<string>()
  const check = (kind: keyof typeof owned, id?: string) => {
    if (!id) return
    if (!owned[kind].has(id)) throw createError({ statusCode: 404, message: `${kind} not found` })
    if (seen.has(id)) {
      throw createError({ statusCode: 400, message: 'Plan contains the same item twice' })
    }
    seen.add(id)
  }
  for (const block of blocks) {
    check('Block', block.id)
    for (const week of block.weeks) {
      check('Week', week.id)
      for (const workout of week.workouts) check('Workout', workout.id)
    }
  }
}

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const id = getRouterParam(event, 'id')
  const context = getLibraryAccessContext(session.user)
  const ownerIds = getReadableLibraryOwnerIds(context, context.isCoaching ? 'all' : 'athlete')
  const body = await readBody(event)

  const validation = architectPatchSchema.safeParse(body)
  if (!validation.success) {
    throw createError({ statusCode: 400, message: validation.error.message })
  }

  const loadPlan = async (client: Prisma.TransactionClient): Promise<any> => {
    const plan = await client.trainingPlan.findFirst({
      where: { id, userId: { in: ownerIds } },
      include: {
        goal: { include: { events: true } },
        blocks: {
          include: {
            weeks: {
              include: {
                workouts: {
                  include: {
                    completedWorkouts: COMPLETION_FIELDS.completedWorkouts,
                    publishTargets: PUBLISHED_EVENT_TARGETS
                  }
                }
              }
            }
          }
        }
      }
    })
    if (!plan) throw createError({ statusCode: 404, message: 'Plan not found' })
    return plan
  }

  const {
    revision,
    name,
    description,
    coachNotes,
    athleteNotes,
    difficulty,
    strategy,
    recoveryRhythm,
    isPublic,
    blocks: sentBlocks
  } = validation.data

  for (const block of sentBlocks) {
    for (const week of block.weeks) {
      for (const workout of week.workouts) {
        if (!workout.structuredWorkout) continue
        const canonical = adaptStructuredWorkout(workout.structuredWorkout, { source: 'TEMPLATE' })
        if (!canonical || canonical.diagnostics?.length) {
          throw createError({
            statusCode: 422,
            message: `Workout "${workout.title}" has unresolved target units.`,
            data: { diagnostics: canonical?.diagnostics || [] }
          })
        }
        workout.structuredWorkout = canonical
      }
    }
  }
  const stableBlocks = withStableIds(id!, sentBlocks)
  const request = requestFingerprint(body)
  const removedWorkoutIds = new Set(validation.data.removedWorkoutIds)
  const removedGeneratedIds = new Set(validation.data.removedGeneratedIds)

  const currentPlan = await loadPlan(prisma)
  const planOwnerId: string = currentPlan.userId || session.user.id
  const hasStructures = sentBlocks.some((block) =>
    block.weeks.some((week) => week.workouts.some((workout) => workout.structuredWorkout))
  )
  const profiles = hasStructures ? await sportSettingsRepository.getByUserId(planOwnerId) : []

  /**
   * The request as it applies to this version of the plan. An older editor must not save: it would
   * undo what it does not know. The repeat of a save whose answer got lost is no older editor:
   * `savedAnswer` is what it missed.
   */
  const applyTo = async (plan: any, client: Prisma.TransactionClient) => {
    const { blocks, idMap } = assignStoredIds(plan, stableBlocks)
    if (revision !== undefined) {
      const storedRevision = planRevision(plan)
      if (storedRevision !== revision) {
        const answer = await findSaveAnswer(client, id!, planOwnerId, request, storedRevision)
        if (answer) return { blocks, idMap, savedAnswer: answer }
        const requested = { ...validation.data, blocks }
        if (!(await isPlanAlreadySaved(client, plan, planOwnerId, requested, profiles))) {
          throw planChangedError()
        }
        const adjustedWeeks = weeksWithOtherStatus(plan, blocks)
        return {
          blocks,
          idMap,
          savedAnswer: {
            success: true,
            idMap,
            revision: storedRevision,
            ...(Object.keys(adjustedWeeks).length > 0 && { adjustedWeeks })
          }
        }
      }
    }
    assertOwnIds(plan, blocks)
    // Without a revision, a removal cannot be told from an item that another editor has added, and
    // without a list of what the athlete removed, not from a workout whose new week was removed.
    const isOnCalendar = plan.isTemplate === false
    const listsRemovals = validation.data.removedWorkoutIds !== undefined
    if (
      (revision === undefined || (isOnCalendar && !listsRemovals)) &&
      removesStoredItems(plan, blocks)
    ) {
      throw planChangedError()
    }
    if (!isOnCalendar) return { blocks, idMap }
    const removedIds = new Set([...removedWorkoutIds, ...removedGeneratedIds])
    return { blocks: withLeftOutWorkouts(plan, blocks, removedIds), idMap }
  }
  // Refuses most requests without a lock
  const { savedAnswer } = await applyTo(currentPlan, prisma)
  if (savedAnswer) {
    await resumeArchitectFollowUp(currentPlan, planOwnerId)
    return savedAnswer
  }

  const timezone = currentPlan.isTemplate === false ? await getUserTimezone(planOwnerId) : 'UTC'
  const today = getUserLocalDate(timezone)

  let queuedRemovals = 0
  let movedPublishedIds: string[] = []
  let fuelingDates: Date[] = []
  let skippedAdherenceIds: string[] = []
  let reopenedIds: string[] = []
  let replannedIds: string[] = []
  let savedBefore: any = null
  const restarts: Array<
    Pick<
      Parameters<typeof restartStructureGeneration>[0],
      'plannedWorkoutId' | 'run' | 'keepOverrides' | 'structureRevision'
    >
  > = []
  const result = await prisma.$transaction(
    async (tx) => {
      // Two saves at the same time take turns; the second one sees the plan of the first. Nor may a
      // workout be completed or moved between the look at it and its update.
      await lockUser(tx, planOwnerId)
      await tx.$queryRaw`SELECT "id" FROM "TrainingPlan" WHERE "id" = ${id} FOR UPDATE`
      // Runs before the workouts, the lock order of the structure generation: otherwise a deadlock.
      await tx.$queryRaw`
        SELECT run."id" FROM "WorkoutStructureGenerationRun" run
        JOIN "PlannedWorkout" workout ON workout."id" = run."plannedWorkoutId"
        JOIN "TrainingWeek" week ON week."id" = workout."trainingWeekId"
        JOIN "TrainingBlock" block ON block."id" = week."blockId"
        WHERE block."trainingPlanId" = ${id} AND run."status" IN ('PENDING', 'RUNNING')
        ORDER BY run."id" FOR UPDATE OF run`
      await tx.$queryRaw`
        SELECT workout."id" FROM "PlannedWorkout" workout
        JOIN "TrainingWeek" week ON week."id" = workout."trainingWeekId"
        JOIN "TrainingBlock" block ON block."id" = week."blockId"
        WHERE block."trainingPlanId" = ${id}
        ORDER BY workout."id" FOR UPDATE OF workout`
      const plan = await loadPlan(tx)
      const { blocks: incomingBlocks, idMap, savedAnswer } = await applyTo(plan, tx)
      if (savedAnswer) {
        savedBefore = plan
        return savedAnswer
      }

      const planBlocks: any[] = plan.blocks
      const planWeeks: any[] = planBlocks.flatMap((block) => block.weeks)
      const ownedBlockIds = planBlocks.map((block) => block.id as string)
      const ownedWeekIds = planWeeks.map((week) => week.id as string)
      const ownedWorkoutIds = planWeeks.flatMap((week) =>
        week.workouts.map((workout: any) => workout.id as string)
      )
      const keptIds = new Set(
        incomingBlocks.flatMap((block) => [
          block.id,
          ...block.weeks.flatMap((week) => [week.id, ...week.workouts.map((workout) => workout.id)])
        ])
      )
      const removedFrom = (ownedIds: string[]) => ownedIds.filter((oid) => !keptIds.has(oid))
      const blocksToDelete = removedFrom(ownedBlockIds)
      const weeksToDelete = removedFrom(ownedWeekIds)
      const isActivePlan = plan.isTemplate === false
      // An active plan's workouts are on the athlete's calendar: removing their week only detaches
      // them.
      const missingWorkoutIds = removedFrom(ownedWorkoutIds)
      const workoutsToDelete = isActivePlan
        ? missingWorkoutIds.filter((oid) => removedWorkoutIds.has(oid))
        : missingWorkoutIds
      const generatedToDelete = isActivePlan
        ? missingWorkoutIds.filter((oid) => removedGeneratedIds.has(oid))
        : []
      // What a coach writes into the plan of an athlete stays part of the plan.
      const isOwnActivePlan = isActivePlan && context.actorUserId === planOwnerId
      const DAY_MS = 24 * 60 * 60 * 1000
      const toUtcMidnight = (value: Date | string) => {
        const parsed = new Date(value)
        return new Date(
          Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate())
        )
      }
      const storedDay = (value?: Date | string | null) =>
        value && new Date(value).getTime() > 0 ? toUtcMidnight(value) : undefined
      const existingBlocksById = new Map<string, any>(
        (plan.blocks || []).map((b: any) => [b.id as string, b])
      )
      const storedWorkouts = new Map<string, any>(
        planWeeks.flatMap((week) => week.workouts.map((workout: any) => [workout.id, workout]))
      )
      const existingWeeksById = new Map<string, any>(
        (plan.blocks || []).flatMap((b: any) =>
          (b.weeks || []).map((w: any) => [w.id as string, w])
        )
      )
      const activePlanBaseStart = (() => {
        if (!isActivePlan) return new Date(0)
        if (plan.startDate) return toUtcMidnight(plan.startDate)
        const firstBlockStart = (plan.blocks || [])
          .map((b: any) => b.startDate)
          .find((d: any) => d && new Date(d).getTime() > 0)
        return firstBlockStart ? toUtcMidnight(firstBlockStart) : toUtcMidnight(new Date())
      })()

      const previousSlots = new Map<
        string,
        {
          weekId: string
          weekdays: number[]
          completed: boolean
          date: Date
          externalId: string
          category: string | null
          managedBy: string
        }
      >()
      for (const week of existingWeeksById.values()) {
        for (const workout of week.workouts) {
          previousSlots.set(workout.id, {
            weekId: week.id,
            // A page from before the release sends no revision. It shows the stored weekday, or the
            // one of the date if it loaded the plan after the release. Neither means that the
            // workout was moved.
            weekdays: [
              planWeekday(plan, workout),
              ...(revision === undefined ? [templateWeekday(workout)] : [])
            ],
            completed: isCompletedInPlan(workout),
            date: workout.date,
            externalId: workout.externalId,
            category: workout.category,
            managedBy: workout.managedBy
          })
        }
      }

      const hasNewWeeks =
        isActivePlan && incomingBlocks.some((block) => block.weeks.some((week) => !week.id))
      const weekDates = (week?: any) => {
        const start = storedDay(week?.startDate)
        return start && { start, end: storedDay(week.endDate) ?? addUtcDays(start, 6) }
      }
      const plannedBlocks = incomingBlocks.map((block) => ({
        order: block.order,
        durationWeeks: block.durationWeeks,
        startDate: storedDay(existingBlocksById.get(block.id ?? '')?.startDate),
        weeks: block.weeks.map((week) => {
          const existing = existingWeeksById.get(week.id ?? '')
          return {
            weekNumber: week.weekNumber,
            isNew: !existing,
            dates: weekDates(existing),
            hasCompletedWorkout: existing?.workouts.some(
              (workout: any) => previousSlots.get(workout.id)?.completed
            )
          }
        })
      }))
      const { weekSlots, blockStarts } = placePlanWeeks(
        activePlanBaseStart,
        plannedBlocks,
        today,
        isActivePlan
          ? weeksToDelete.flatMap((weekId) => weekDates(existingWeeksById.get(weekId)) ?? [])
          : []
      )
      const slotOf = (blockIndex: number, weekIndex: number) =>
        weekSlots.get(plannedBlocks[blockIndex]!.weeks[weekIndex]!)!
      const shiftedWeekIds = new Set(
        incomingBlocks.flatMap((block, blockIndex) =>
          block.weeks.flatMap((week, weekIndex) =>
            slotOf(blockIndex, weekIndex).shiftDays ? [week.id!] : []
          )
        )
      )

      if (hasNewWeeks || (isActivePlan && shiftedWeekIds.size)) assertPlanEditable(plan)
      // The weeks generated for days whose week goes away or moves no longer count as current.
      for (const weekId of isActivePlan ? [...weeksToDelete, ...shiftedWeekIds] : []) {
        const dates = weekDates(existingWeeksById.get(weekId))
        if (!dates || dates.end < today) continue
        await endGeneratedWeeks(tx, planOwnerId, id!, laterDay(dates.start, today), dates.end)
      }

      const lastWeek = (weeks: Array<{ start: Date; end: Date }>) =>
        weeks.reduce<{ start: Date; end: Date } | null>(
          (last, week) => (!last || week.end > last.end ? week : last),
          null
        )
      // Of the stored plan, so also when the request removes that week
      const previousLastWeek = lastWeek(planWeeks.flatMap((week) => weekDates(week) ?? []))
      const newLastWeek = lastWeek([...weekSlots.values()])
      const endShiftDays =
        isActivePlan && previousLastWeek && newLastWeek
          ? (newLastWeek.end.getTime() - previousLastWeek.end.getTime()) / DAY_MS
          : 0
      const addedDays = hasNewWeeks ? endShiftDays : 0
      const goal = plan.goal as GoalDates | null
      // The race of a plan stays where it is. The athlete is told when the plan now ends after it.
      const endsOnGoalDay =
        endShiftDays !== 0 && goal && plan.targetDate && isGoalDay(plan.targetDate, goal, timezone)
      const goalDay = addedDays > 0 && goal ? findLastGoalDay(goal, timezone) : null
      const raceBeforeLastWeek =
        goalDay && previousLastWeek!.end >= goalDay && newLastWeek!.start > goalDay
          ? goalDay.toISOString().slice(0, 10)
          : null
      const rhythm = applyArchitectRhythm({
        plan,
        blocks: incomingBlocks,
        recoveryRhythm,
        today,
        datesOf: (blockIndex, weekIndex) =>
          isActivePlan ? slotOf(blockIndex, weekIndex) : undefined
      })
      const adjustedWeeks: AdjustedWeeks = {}
      reopenedIds = []
      const usedTemplateIds: string[] = []
      const movedIds: string[] = []
      const changedWorkouts: Array<{ stored: any; changed: Record<string, any> }> = []
      fuelingDates = []
      // Workouts whose changes Intervals.icu has to get, although they stay on their day
      const resentIds: string[] = []
      // The athlete may have moved a new workout out of the plan, before this repeat of its save
      const newWorkoutIds = incomingBlocks.flatMap((block) =>
        block.weeks.flatMap((week) =>
          week.workouts.flatMap((workout) => (workout.id ? [] : (workout.newId ?? [])))
        )
      )
      const takenIds = new Set(
        newWorkoutIds.length
          ? (
              await tx.plannedWorkout.findMany({
                where: { id: { in: newWorkoutIds } },
                select: { id: true }
              })
            ).map((workout) => workout.id)
          : []
      )
      // Workouts of shifted weeks that keep their day, and so may belong to another week now
      const keptInPlaceIds = generatedToDelete.filter(
        (oid) => !weeksToDelete.includes(previousSlots.get(oid)!.weekId)
      )
      /** What is left of these days once their week is off, as on the dashboard. */
      const daysOff: Array<{ from: Date; to: Date }> = []
      const shiftedEventIds = [...previousSlots.values()]
        .filter((workout) => shiftedWeekIds.has(workout.weekId))
        .map((workout) => workout.externalId)
      const raceIds = await findRaceIds(tx, planOwnerId, shiftedEventIds)

      // 1. Update Plan Level Meta
      await tx.trainingPlan.update({
        where: { id },
        data: {
          name: name !== undefined ? name : undefined,
          description: description !== undefined ? description : undefined,
          coachNotes: coachNotes !== undefined ? coachNotes : undefined,
          athleteNotes: athleteNotes !== undefined ? athleteNotes : undefined,
          difficulty: difficulty !== undefined ? difficulty : undefined,
          strategy: strategy !== undefined ? strategy : undefined,
          recoveryRhythm: recoveryRhythm !== undefined ? recoveryRhythm : undefined,
          isPublic: isPublic !== undefined ? isPublic : undefined,
          ...(endShiftDays !== 0 && plan.targetDate && !endsOnGoalDay
            ? { targetDate: addUtcDays(new Date(plan.targetDate), endShiftDays) }
            : {})
        }
      })

      // 2. Iterate Blocks
      for (const [blockIndex, bData] of incomingBlocks.entries()) {
        let blockId = bData.id
        const blockStartDate = isActivePlan
          ? blockStarts.get(plannedBlocks[blockIndex]!)!
          : new Date(0)
        const previousBlockStart = plannedBlocks[blockIndex]!.startDate
        const isBlockShifted =
          isActivePlan &&
          previousBlockStart !== undefined &&
          previousBlockStart.getTime() !== blockStartDate.getTime()

        if (blockId) {
          // Update existing block (id already verified against this plan)
          await tx.trainingBlock.update({
            where: { id: blockId },
            data: {
              name: bData.name,
              type: bData.type,
              primaryFocus: bData.primaryFocus,
              durationWeeks: bData.durationWeeks,
              order: bData.order,
              ...(rhythm.changed && { recoveryWeekIndex: recoveryRhythm }),
              ...(isBlockShifted ? { startDate: blockStartDate } : {})
            }
          })
        } else {
          // Create new block
          const newBlock = await tx.trainingBlock.create({
            data: {
              id: bData.newId,
              plan: { connect: { id } },
              name: bData.name,
              type: bData.type,
              primaryFocus: bData.primaryFocus,
              durationWeeks: bData.durationWeeks,
              order: bData.order,
              startDate: blockStartDate
            }
          })
          blockId = newBlock.id
          if (bData.tempId) idMap[bData.tempId] = newBlock.id
        }

        // 3. Iterate Weeks
        for (const [weekIndex, wData] of bData.weeks.entries()) {
          let weekId = wData.id
          const existingWeek = weekId ? existingWeeksById.get(weekId) : null
          const slot = slotOf(blockIndex, weekIndex)
          const weekStartDate = isActivePlan ? slot.start : new Date(0)
          const weekEndDate = isActivePlan ? slot.end : new Date(0)
          const shiftDays = isActivePlan ? slot.shiftDays : 0
          const adjusted = rhythm.weeks.get(wData)
          const volumeTargetMinutes = adjusted?.volumeTargetMinutes ?? wData.volumeTargetMinutes
          const tssTarget = adjusted?.tssTarget ?? wData.tssTarget

          if (weekId) {
            // id already verified against this plan's weeks
            const clearFocus =
              wData.focus !== undefined && (wData.focus || null) !== (existingWeek?.focus || null)
            const turnsOff =
              isActivePlan &&
              !isRestWeek(existingWeek) &&
              isRestWeek({ volumeTargetMinutes, tssTarget })
            if (turnsOff && weekEndDate >= today) {
              daysOff.push({ from: laterDay(weekStartDate, today), to: weekEndDate })
            }
            // Every save writes all weeks. One that keeps its targets keeps their age too, by which
            // `ownTssTarget` knows a target that an older change of the volume left behind.
            const keepsTargets =
              volumeTargetMinutes === existingWeek?.volumeTargetMinutes &&
              tssTarget === existingWeek?.tssTarget
            await tx.trainingWeek.update({
              where: { id: weekId },
              data: {
                blockId,
                weekNumber: wData.weekNumber,
                volumeTargetMinutes,
                tssTarget,
                ...(adjusted && { isRecovery: adjusted.isRecovery }),
                ...(keepsTargets && { updatedAt: existingWeek?.updatedAt }),
                ...(shiftDays ? { startDate: weekStartDate, endDate: weekEndDate } : {}),
                focus: wData.focus,
                focusKey:
                  wData.focusKey !== undefined ? wData.focusKey : clearFocus ? null : undefined,
                focusLabel:
                  wData.focusLabel !== undefined ? wData.focusLabel : clearFocus ? null : undefined
              }
            })
          } else {
            const newWeek = await tx.trainingWeek.create({
              data: {
                id: wData.newId,
                blockId: blockId!,
                weekNumber: wData.weekNumber,
                volumeTargetMinutes,
                tssTarget,
                isRecovery: adjusted?.isRecovery ?? wData.isRecovery,
                focus: wData.focus,
                focusKey: wData.focusKey,
                focusLabel: wData.focusLabel,
                startDate: weekStartDate,
                endDate: weekEndDate
              }
            })
            weekId = newWeek.id
            if (wData.tempId) idMap[wData.tempId] = newWeek.id
          }

          if (adjusted) {
            const { isRecovery } = adjusted
            adjustedWeeks[weekId!] = { isRecovery, volumeTargetMinutes, tssTarget }
          }

          // 4. Iterate Workouts
          for (const woData of wData.workouts) {
            const stored = storedWorkouts.get(woData.id ?? '')
            const { fields, structureChanged } = architectWorkoutWrite(
              !stored && isActivePlan && woData.libraryTemplateId
                ? athletesLibrarySession(woData, profiles)
                : woData,
              stored,
              profiles,
              validation.data.sendsNullLoads
            )
            if (woData.id) {
              // id already verified against this plan's workouts
              const previous = previousSlots.get(woData.id)
              const slotChanged =
                isActivePlan &&
                (previous?.weekId !== weekId || !previous?.weekdays.includes(woData.dayIndex))
              // A finished session stays on its day; only its other fields follow the editor.
              const keepsSlot = slotChanged && previous?.completed
              const moved = slotChanged && !keepsSlot
              // An unfinished session goes along with its week. A race of the athlete has its own date.
              const isInShiftedWeek = isActivePlan && shiftedWeekIds.has(previous?.weekId ?? '')
              const shifts =
                isInShiftedWeek &&
                !slotChanged &&
                !previous!.completed &&
                toUtcMidnight(previous!.date) >= today &&
                !isAthleteRace(previous!, raceIds)
              if (isInShiftedWeek && !moved && !shifts) keptInPlaceIds.push(woData.id)
              const newDate = moved
                ? templateWorkoutDate(weekStartDate, woData.dayIndex)
                : shifts
                  ? addUtcDays(new Date(previous!.date), shiftDays)
                  : null
              if (newDate) {
                movedIds.push(woData.id)
                fuelingDates.push(new Date(previous!.date), newDate)
                if (isHeldBySkip(stored)) reopenedIds.push(woData.id)
              }
              const changed = changedSessionFields(stored, fields)
              if (Object.keys(changed).length > 0) {
                changedWorkouts.push({ stored, changed })
                const changesLoad = isReplanned(stored, changed) || 'category' in changed
                if (isActivePlan && !newDate && changesLoad) {
                  fuelingDates.push(new Date(stored.date))
                }
                if (stored.syncStatus === 'PENDING' || changesPublishedEvent(stored, changed)) {
                  resentIds.push(woData.id)
                }
              }
              // A generation that still runs worked from the old session.
              const replacesGeneration =
                structureChanged || 'type' in changed || 'durationSec' in changed
              if (replacesGeneration) {
                const run = await findActiveStructureGenerationRun(woData.id)
                const after = { ...stored, ...changed }
                if (
                  run &&
                  !hasRenderableStructure(after.structuredWorkout) &&
                  !hasNoDuration(after)
                ) {
                  const keepOverrides = !('type' in changed)
                  restarts.push({
                    plannedWorkoutId: woData.id,
                    run,
                    keepOverrides,
                    structureRevision: stored.structureRevision + (structureChanged ? 1 : 0)
                  })
                  await markRunForRestart(tx, woData.id, run, keepOverrides)
                }
                await supersedeActiveStructureGenerationRuns(woData.id, tx)
              }
              const targetWeekId =
                keepsSlot && keptIds.has(previous!.weekId) ? previous!.weekId : weekId
              // A session of an active plan that the editor left as it was gets no write that
              // marks it as changed; a template is written whole.
              const isContentEdit = structureChanged || Object.keys(changed).length > 0
              const writesAll = !isActivePlan
              const changesSport =
                Boolean(woData.type) &&
                (isOtherSport(stored.type, woData.type!) ||
                  (!hasRenderableStructure(stored.structuredWorkout) &&
                    !woData.structuredWorkout &&
                    isMovedToOtherSport(stored.type, woData.type!)))
              const data: Prisma.PlannedWorkoutUncheckedUpdateInput = {
                ...((writesAll || targetWeekId !== previous!.weekId) && {
                  trainingWeekId: targetWeekId
                }),
                ...(newDate ? { date: newDate, ...reopenIfSkipped(stored) } : {}),
                ...(!keepsSlot &&
                  (writesAll || woData.dayIndex !== stored.dayIndex) && {
                    dayIndex: woData.dayIndex
                  }),
                ...(!keepsSlot &&
                  (writesAll || woData.weekIndex !== stored.weekIndex) && {
                    weekIndex: woData.weekIndex
                  }),
                ...((writesAll || isContentEdit) && {
                  ...fields,
                  ...(changesSport && NO_GENERATION_SETTINGS),
                  // An editor opened before this save must not overwrite the new structure.
                  ...(structureChanged ? { structureRevision: { increment: 1 } } : {}),
                  ...(replacesGeneration ? { generationRevision: { increment: 1 } } : {}),
                  modifiedLocally: true
                })
              }
              if (Object.keys(data).length > 0) {
                await tx.plannedWorkout.update({
                  where: { id: woData.id },
                  data: {
                    ...data,
                    ...(isOwnActivePlan && isContentEdit
                      ? athleteTakeoverFields({ ...stored, id: woData.id })
                      : {})
                  }
                })
              }
              if (structureChanged && stored.syncStatus === 'PENDING') {
                // The queue drops a publication of an older revision, also the first one.
                await tx.syncQueue.updateMany({
                  where: {
                    userId: planOwnerId,
                    entityType: 'planned_workout',
                    entityId: woData.id,
                    operation: { in: ['CREATE', 'UPDATE'] },
                    status: 'PENDING'
                  },
                  data: { structureRevision: stored.structureRevision + 1 }
                })
              }
            } else {
              const workoutDate = isActivePlan
                ? templateWorkoutDate(weekStartDate, woData.dayIndex)
                : new Date(woData.dayIndex * DAY_MS)
              if (isActivePlan) fuelingDates.push(workoutDate)
              const newWorkout = await tx.plannedWorkout.create({
                data: {
                  id: takenIds.has(woData.newId ?? '') ? undefined : woData.newId,
                  userId: planOwnerId,
                  trainingWeekId: weekId,
                  externalId: `tmpl_${id}_${Math.random().toString(36).substr(2, 9)}`,
                  date: workoutDate,
                  dayIndex: woData.dayIndex,
                  weekIndex: woData.weekIndex,
                  startTime: woData.startTime && normalizeStartTime(woData.startTime),
                  fuelingStrategy: woData.fuelingStrategy,
                  ...fields,
                  // Steps by heart rate or effort give none, so the planned ones stay
                  distanceMeters: fields.distanceMeters ?? woData.distanceMeters,
                  workIntensity: fields.workIntensity ?? woData.workIntensity,
                  // The athlete's own stay when the week is recalculated or the plan cleared.
                  managedBy: isOwnActivePlan ? 'USER' : 'COACH_WATTS',
                  modifiedLocally: true
                }
              })
              if (woData.tempId) idMap[woData.tempId] = newWorkout.id
              if (woData.libraryTemplateId) usedTemplateIds.push(woData.libraryTemplateId)
            }
          }
        }
      }

      // 5. Handle Deletions last, once moved workouts and weeks have left their old parent.
      // Workouts go first: deleting a week only detaches the workouts still in it.
      if (generatedToDelete.length > 0) {
        queuedRemovals += await removeGeneratedPlannedWorkouts(
          tx,
          planOwnerId,
          ownedWeekIds,
          today,
          {
            id: { in: generatedToDelete },
            // Added by hand in this editor before such sessions were stored as the athlete's
            NOT: { externalId: { startsWith: `tmpl_${id}_` } }
          }
        )
        fuelingDates.push(
          ...generatedToDelete.map((oid) => new Date(storedWorkouts.get(oid)!.date))
        )
      }
      for (const { from, to } of daysOff) {
        await endGeneratedWeeks(tx, planOwnerId, id!, from, to)
        if (plan.status !== 'ACTIVE') continue
        // Sessions of a replaced plan can still wait there for those of this one.
        const left = await clearEndedPlans(tx, planOwnerId, { from, to })
        fuelingDates.push(...left.dates)
        queuedRemovals += left.queuedRemovals
      }
      if (isActivePlan && weeksToDelete.length > 0) {
        fuelingDates.push(
          ...weeksToDelete.flatMap((weekId) =>
            existingWeeksById.get(weekId)!.workouts.map((workout: any) => new Date(workout.date))
          )
        )
      }
      if (workoutsToDelete.length > 0) {
        const removal = await deletePlannedWorkoutsAndQueueRemovals(
          tx,
          planOwnerId,
          { id: { in: workoutsToDelete }, trainingWeek: { block: { trainingPlanId: id } } },
          // Or the next import would bring the imported ones back.
          { hideImported: true }
        )
        queuedRemovals += removal.queued
        if (isActivePlan) {
          fuelingDates.push(
            ...workoutsToDelete.map((oid) => new Date(storedWorkouts.get(oid)!.date))
          )
        }
      }
      if (weeksToDelete.length > 0) {
        await tx.trainingWeek.deleteMany({
          where: { id: { in: weeksToDelete }, block: { trainingPlanId: id } }
        })
      }
      if (blocksToDelete.length > 0) {
        await tx.trainingBlock.deleteMany({
          where: { id: { in: blocksToDelete }, trainingPlanId: id }
        })
      }

      await relinkPlanWorkouts(tx, id!, keptInPlaceIds)

      const outdatedIds = [...new Set([...movedIds, ...resentIds])]
      if (outdatedIds.length) {
        movedPublishedIds = await markMovedPlannedWorkouts(tx, planOwnerId, {
          id: { in: outdatedIds }
        })
      }

      // Last, so that the library sessions are locked only briefly
      await countLibrarySessionUses(session.user as LibraryUser, usedTemplateIds, tx)

      replannedIds = changedWorkouts
        .filter(({ stored, changed }) => isReplanned(stored, changed))
        .map(({ stored }) => stored.id as string)
      skippedAdherenceIds = await discardReplannedAdherence(tx, replannedIds)

      const answer = {
        success: true,
        idMap,
        revision: await readPlanRevision(tx, id!),
        ...(Object.keys(adjustedWeeks).length > 0 && { adjustedWeeks }),
        ...(raceBeforeLastWeek ? { raceBeforeLastWeek } : {})
      }
      await rememberSave(tx, id!, planOwnerId, request, answer)
      return answer
    },
    { timeout: 30_000 }
  )
  if (savedBefore) {
    await resumeArchitectFollowUp(savedBefore, planOwnerId)
    return result
  }
  if (movedPublishedIds.length) await queueMovedPlannedWorkouts(planOwnerId, movedPublishedIds)
  await resumeHeldPublications(planOwnerId, reopenedIds)
  await processQueuedRemovals(queuedRemovals)
  await discardAdherenceRecords(skippedAdherenceIds)
  await markAnalysesOfReplanned(replannedIds)
  for (const restart of restarts) {
    await restartStructureGeneration({ userId: planOwnerId, ...restart })
  }
  await refreshStoredFuelingPlans(planOwnerId, fuelingDates, 'PlanArchitect')
  return result
})
