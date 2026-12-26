import { Prisma } from '@prisma/client'
import { getServerSession } from '../../../../utils/session'
import { prisma } from '../../../../utils/db'
import {
  getLibraryAccessContext,
  getReadableLibraryOwnerIds
} from '../../../../utils/library-access'
import { planRevision, readPlanRevision } from '../../../../utils/plans/plan-revision'
import {
  planWeekday,
  templateWeekday,
  templateWorkoutDate
} from '../../../../utils/plans/template-dates'
import { z } from 'zod/v3'
import { adaptStructuredWorkout } from '../../../../../shared/structured-workout-contract'
import { buildTemplateStructureWriteData } from '../../../../utils/canonical-planned-workout-write'
import { countLibrarySessionUses, type LibraryUser } from '../../../../utils/library-usage'
import { sportSettingsRepository } from '../../../../utils/repositories/sportSettingsRepository'
import {
  markMovedPlannedWorkouts,
  queueMovedPlannedWorkouts,
  processQueuedRemovals
} from '../../../../utils/planned-workout-service'
import { refreshStoredFuelingPlans } from '../../../../utils/nutrition/refresh-stored-fueling'
import { deletePlannedWorkoutsAndQueueRemovals } from '../../../../utils/published-event-removal'
import { getUserLocalDate, getUserTimezone } from '../../../../utils/date'
import { relinkPlanWorkouts } from '../../../../utils/plan-logic'
import { findLastGoalDay, isGoalDay, type GoalDates } from '../../../../utils/plans/goal-days'
import { addUtcDays, placePlanWeeks } from '../../../../utils/plans/insert-weeks'
import { RACE_CATEGORIES } from '../../../../utils/planned-sessions'

const architectPatchSchema = z.object({
  // Of the plan as the editor loaded it. Pages opened before a release leave it out.
  revision: z.string().optional(),
  name: z.string().optional(),
  description: z.string().optional(),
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

  const plan = await (prisma as any).trainingPlan.findFirst({
    where: { id, userId: { in: ownerIds } },
    include: {
      goal: { include: { events: true } },
      blocks: {
        include: {
          weeks: {
            include: {
              workouts: {
                include: {
                  _count: { select: { completedWorkouts: { where: { isDuplicate: false } } } }
                }
              }
            }
          }
        }
      }
    }
  })

  if (!plan) throw createError({ statusCode: 404, message: 'Plan not found' })
  const planOwnerId = plan.userId || session.user.id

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
    blocks: incomingBlocks
  } = validation.data

  // Everything missing from the request is deleted, so an older editor must not save.
  if (revision !== undefined && planRevision(plan) !== revision) throw planChangedError()

  // Nested ids in the body must belong to this ownership-verified plan.
  // Reject foreign block/week/workout ids before any mutation (IDOR guard).
  const ownedBlockIds = new Set(plan.blocks.map((b: any) => b.id as string))
  const ownedWeekIds = new Set(
    plan.blocks.flatMap((b: any) => b.weeks.map((w: any) => w.id as string))
  )
  const ownedWorkoutIds = new Set(
    plan.blocks.flatMap((b: any) =>
      b.weeks.flatMap((w: any) => w.workouts.map((wo: any) => wo.id as string))
    )
  )
  const structuredWorkoutIds = new Set(
    plan.blocks.flatMap((b: any) =>
      b.weeks.flatMap((w: any) =>
        w.workouts.filter((wo: any) => wo.structuredWorkout).map((wo: any) => wo.id as string)
      )
    )
  )
  const isPersistedId = (value?: string) => Boolean(value && !value.startsWith('temp-'))
  const keptIds = new Set<string>()
  const keepId = (value?: string) => {
    if (!isPersistedId(value)) return
    if (keptIds.has(value!)) {
      throw createError({ statusCode: 400, message: 'Plan contains the same item twice' })
    }
    keptIds.add(value!)
  }

  for (const block of incomingBlocks) {
    if (isPersistedId(block.id) && !ownedBlockIds.has(block.id!)) {
      throw createError({ statusCode: 404, message: 'Block not found' })
    }
    keepId(block.id)
    for (const week of block.weeks) {
      if (isPersistedId(week.id) && !ownedWeekIds.has(week.id!)) {
        throw createError({ statusCode: 404, message: 'Week not found' })
      }
      keepId(week.id)
      for (const workout of week.workouts) {
        if (isPersistedId(workout.id) && !ownedWorkoutIds.has(workout.id!)) {
          throw createError({ statusCode: 404, message: 'Workout not found' })
        }
        keepId(workout.id)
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

  const removedFrom = (ownedIds: Set<string>) => [...ownedIds].filter((oid) => !keptIds.has(oid))
  const blocksToDelete = removedFrom(ownedBlockIds as Set<string>)
  const weeksToDelete = removedFrom(ownedWeekIds as Set<string>)
  // An active plan's workouts are on the athlete's calendar: removing their week only detaches them.
  const detachedWorkoutIds = new Set(
    plan.isTemplate
      ? []
      : plan.blocks.flatMap((b: any) =>
          b.weeks
            .filter((w: any) => !keptIds.has(w.id))
            .flatMap((w: any) => w.workouts.map((wo: any) => wo.id as string))
        )
  )
  const workoutsToDelete = removedFrom(ownedWorkoutIds as Set<string>).filter(
    (oid) => !detachedWorkoutIds.has(oid)
  )

  const isActivePlan = plan.isTemplate === false
  const DAY_MS = 24 * 60 * 60 * 1000
  const toUtcMidnight = (value: Date | string) => {
    const parsed = new Date(value)
    return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()))
  }
  const storedDay = (value?: Date | string | null) =>
    value && new Date(value).getTime() > 0 ? toUtcMidnight(value) : undefined
  const existingBlocksById = new Map<string, any>(
    (plan.blocks || []).map((b: any) => [b.id as string, b])
  )
  const existingWeeksById = new Map<string, any>(
    (plan.blocks || []).flatMap((b: any) => (b.weeks || []).map((w: any) => [w.id as string, w]))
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
    }
  >()
  for (const week of existingWeeksById.values()) {
    for (const workout of week.workouts) {
      previousSlots.set(workout.id, {
        weekId: week.id,
        // A page from before the release sends no revision. It shows the stored weekday, or the one of
        // the date if it loaded the plan after the release. Neither means that the workout was moved.
        weekdays: [
          planWeekday(plan, workout),
          ...(revision === undefined ? [templateWeekday(workout)] : [])
        ],
        completed: Boolean(
          workout.completed ||
          workout.completionStatus === 'COMPLETED' ||
          workout._count?.completedWorkouts
        ),
        date: workout.date,
        externalId: workout.externalId,
        category: workout.category
      })
    }
  }

  const hasNewWeeks =
    isActivePlan &&
    incomingBlocks.some((block) => block.weeks.some((week) => !isPersistedId(week.id)))
  const timezone = hasNewWeeks ? await getUserTimezone(planOwnerId) : 'UTC'
  const today = getUserLocalDate(timezone)
  const plannedBlocks = incomingBlocks.map((block) => ({
    order: block.order,
    durationWeeks: block.durationWeeks,
    startDate: storedDay(existingBlocksById.get(block.id ?? '')?.startDate),
    weeks: block.weeks.map((week) => {
      const existing = existingWeeksById.get(week.id ?? '')
      const start = storedDay(existing?.startDate)
      return {
        weekNumber: week.weekNumber,
        isNew: !existing,
        dates: start && { start, end: storedDay(existing.endDate) ?? addUtcDays(start, 6) },
        hasCompletedWorkout: existing?.workouts.some(
          (workout: any) => previousSlots.get(workout.id)?.completed
        )
      }
    })
  }))
  const { weekSlots, blockStarts } = placePlanWeeks(activePlanBaseStart, plannedBlocks, today)
  const slotOf = (blockIndex: number, weekIndex: number) =>
    weekSlots.get(plannedBlocks[blockIndex]!.weeks[weekIndex]!)!
  const shiftedWeekIds = new Set(
    incomingBlocks.flatMap((block, blockIndex) =>
      block.weeks.flatMap((week, weekIndex) =>
        slotOf(blockIndex, weekIndex).shiftDays ? [week.id!] : []
      )
    )
  )

  const lastWeek = (weeks: Array<{ start: Date; end: Date }>) =>
    weeks.reduce<{ start: Date; end: Date } | null>(
      (last, week) => (!last || week.end > last.end ? week : last),
      null
    )
  const previousLastWeek = lastWeek(
    plannedBlocks.flatMap((block) => block.weeks.flatMap((week) => week.dates ?? []))
  )
  const newLastWeek = lastWeek([...weekSlots.values()])
  const addedDays =
    hasNewWeeks && previousLastWeek && newLastWeek
      ? (newLastWeek.end.getTime() - previousLastWeek.end.getTime()) / DAY_MS
      : 0
  const goal = plan.goal as GoalDates | null
  // The race of a plan stays where it is. The athlete is told when the plan now ends after it.
  const endsOnGoalDay =
    addedDays > 0 && goal && plan.targetDate && isGoalDay(plan.targetDate, goal, timezone)
  const goalDay = addedDays > 0 && goal ? findLastGoalDay(goal, timezone) : null
  const raceBeforeLastWeek =
    goalDay && previousLastWeek!.end >= goalDay && newLastWeek!.start > goalDay
      ? goalDay.toISOString().slice(0, 10)
      : null
  const hasStructures = incomingBlocks.some((block) =>
    block.weeks.some((week) => week.workouts.some((workout) => workout.structuredWorkout))
  )
  const profiles = hasStructures ? await sportSettingsRepository.getByUserId(planOwnerId) : []
  let queuedRemovals = 0
  let movedPublishedIds: string[] = []
  let movedDates: Date[] = []
  const result = await prisma.$transaction(
    async (tx) => {
      if (revision !== undefined) {
        // Two saves at the same time take turns; the second one sees the plan of the first.
        await tx.$queryRaw`SELECT "id" FROM "TrainingPlan" WHERE "id" = ${id} FOR UPDATE`
        if ((await readPlanRevision(tx, id!)) !== revision) throw planChangedError()
      }

      // Client temp ID -> database ID, so the editor can keep referring to new rows
      const idMap: Record<string, string> = {}
      const usedTemplateIds: string[] = []
      const movedIds: string[] = []
      movedDates = []
      // Workouts of shifted weeks that keep their day, and so may belong to another week now
      const keptInPlaceIds: string[] = []
      const shiftedEventIds = [...previousSlots.values()]
        .filter((workout) => shiftedWeekIds.has(workout.weekId))
        .map((workout) => workout.externalId)
      const raceEvents = shiftedEventIds.length
        ? await tx.event.findMany({
            where: {
              userId: planOwnerId,
              source: 'intervals',
              externalId: { in: shiftedEventIds }
            },
            select: { externalId: true }
          })
        : []
      const raceIds = new Set(raceEvents.map((race) => race.externalId))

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
          ...(addedDays > 0 && plan.targetDate && !endsOnGoalDay
            ? { targetDate: addUtcDays(new Date(plan.targetDate), addedDays) }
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

        if (blockId && !blockId.startsWith('temp-')) {
          // Update existing block (id already verified against this plan)
          await tx.trainingBlock.update({
            where: { id: blockId },
            data: {
              name: bData.name,
              type: bData.type,
              primaryFocus: bData.primaryFocus,
              durationWeeks: bData.durationWeeks,
              order: bData.order,
              ...(isBlockShifted ? { startDate: blockStartDate } : {})
            }
          })
        } else {
          // Create new block
          const newBlock = await tx.trainingBlock.create({
            data: {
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
          if (bData.id) idMap[bData.id] = newBlock.id
        }

        // 3. Iterate Weeks
        for (const [weekIndex, wData] of bData.weeks.entries()) {
          let weekId = wData.id
          const existingWeek = weekId ? existingWeeksById.get(weekId) : null
          const slot = slotOf(blockIndex, weekIndex)
          const weekStartDate = isActivePlan ? slot.start : new Date(0)
          const weekEndDate = isActivePlan ? slot.end : new Date(0)
          const shiftDays = isActivePlan ? slot.shiftDays : 0

          if (weekId && !weekId.startsWith('temp-')) {
            // id already verified against this plan's weeks
            const clearFocus = wData.focus !== undefined && wData.focus !== existingWeek?.focus
            await tx.trainingWeek.update({
              where: { id: weekId },
              data: {
                blockId,
                weekNumber: wData.weekNumber,
                volumeTargetMinutes: wData.volumeTargetMinutes,
                tssTarget: wData.tssTarget,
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
                blockId: blockId!,
                weekNumber: wData.weekNumber,
                volumeTargetMinutes: wData.volumeTargetMinutes,
                tssTarget: wData.tssTarget,
                focus: wData.focus,
                focusKey: wData.focusKey,
                focusLabel: wData.focusLabel,
                startDate: weekStartDate,
                endDate: weekEndDate
              }
            })
            weekId = newWeek.id
            if (wData.id) idMap[wData.id] = newWeek.id
          }

          // 4. Iterate Workouts
          for (const woData of wData.workouts) {
            const canonicalWrite = woData.structuredWorkout
              ? buildTemplateStructureWriteData({
                  structure: woData.structuredWorkout,
                  sportSettings: sportSettingsRepository.forActivityType(
                    profiles,
                    woData.type || ''
                  ),
                  preservePlannedDuration: woData.durationSec,
                  workoutType: woData.type
                })
              : null
            // An explicit null clears the saved prescription; an omitted structure keeps it
            const clearsStructure =
              woData.structuredWorkout === null && structuredWorkoutIds.has(woData.id)
            const structureFields = clearsStructure
              ? {
                  structuredWorkout: Prisma.JsonNull,
                  structureHash: null,
                  distanceMeters: null,
                  workIntensity: null
                }
              : {
                  ...canonicalWrite?.data,
                  // A TSS the coach entered stands over the structure's estimate. The editor
                  // sends 0 for a session that has none yet.
                  ...(canonicalWrite && (woData.tss ?? 0) > 0 ? { tss: woData.tss } : {})
                }
            if (woData.id && !woData.id.startsWith('temp-')) {
              // id already verified against this plan's workouts
              const previous = previousSlots.get(woData.id)
              const slotChanged =
                isActivePlan &&
                (previous?.weekId !== weekId || !previous?.weekdays.includes(woData.dayIndex))
              // A finished session stays on its day; only its other fields follow the editor.
              const keepsSlot = slotChanged && previous?.completed
              const moved = slotChanged && !keepsSlot
              // An unfinished session goes along with its week. A race has its own date.
              const isInShiftedWeek = isActivePlan && shiftedWeekIds.has(previous?.weekId ?? '')
              const shifts =
                isInShiftedWeek &&
                !slotChanged &&
                !previous!.completed &&
                toUtcMidnight(previous!.date) >= today &&
                !RACE_CATEGORIES.includes(previous!.category ?? '') &&
                !raceIds.has(previous!.externalId)
              if (isInShiftedWeek && !moved && !shifts) keptInPlaceIds.push(woData.id)
              const newDate = moved
                ? templateWorkoutDate(weekStartDate, woData.dayIndex)
                : shifts
                  ? addUtcDays(new Date(previous!.date), shiftDays)
                  : null
              if (newDate) {
                movedIds.push(woData.id)
                movedDates.push(new Date(previous!.date), newDate)
              }
              await tx.plannedWorkout.update({
                where: { id: woData.id },
                data: {
                  trainingWeekId:
                    keepsSlot && keptIds.has(previous!.weekId) ? previous!.weekId : weekId,
                  ...(newDate ? { date: newDate } : {}),
                  ...(keepsSlot ? {} : { dayIndex: woData.dayIndex, weekIndex: woData.weekIndex }),
                  title: woData.title,
                  description: woData.description,
                  type: woData.type,
                  durationSec: woData.durationSec,
                  tss: woData.tss,
                  category: woData.category,
                  ...structureFields,
                  // An editor opened before this save must not overwrite the new structure.
                  ...(canonicalWrite || clearsStructure
                    ? { structureRevision: { increment: 1 } }
                    : {}),
                  modifiedLocally: true // Explicitly set if updating
                }
              })
            } else {
              const workoutDate = isActivePlan
                ? templateWorkoutDate(weekStartDate, woData.dayIndex)
                : new Date(woData.dayIndex * DAY_MS)
              const newWorkout = await tx.plannedWorkout.create({
                data: {
                  userId: planOwnerId,
                  trainingWeekId: weekId,
                  externalId: `tmpl_${id}_${Math.random().toString(36).substr(2, 9)}`,
                  date: workoutDate,
                  dayIndex: woData.dayIndex,
                  weekIndex: woData.weekIndex,
                  title: woData.title,
                  description: woData.description,
                  type: woData.type,
                  durationSec: woData.durationSec,
                  tss: woData.tss,
                  category: woData.category,
                  startTime: woData.startTime,
                  fuelingStrategy: woData.fuelingStrategy,
                  ...structureFields,
                  managedBy: 'COACH_WATTS',
                  modifiedLocally: true
                }
              })
              if (woData.id) idMap[woData.id] = newWorkout.id
              if (woData.libraryTemplateId) usedTemplateIds.push(woData.libraryTemplateId)
            }
          }
        }
      }

      // 5. Handle Deletions last, once moved workouts and weeks have left their old parent.
      // Workouts go first: deleting a week only detaches the workouts still in it.
      if (workoutsToDelete.length > 0) {
        const removal = await deletePlannedWorkoutsAndQueueRemovals(tx, planOwnerId, {
          id: { in: workoutsToDelete },
          trainingWeek: { block: { trainingPlanId: id } }
        })
        queuedRemovals = removal.queued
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

      if (movedIds.length) {
        movedPublishedIds = await markMovedPlannedWorkouts(tx, planOwnerId, {
          id: { in: movedIds }
        })
      }

      // Last, so that the library sessions are locked only briefly
      await countLibrarySessionUses(session.user as LibraryUser, usedTemplateIds, tx)

      return {
        success: true,
        idMap,
        revision: await readPlanRevision(tx, id!),
        ...(raceBeforeLastWeek ? { raceBeforeLastWeek } : {})
      }
    },
    { timeout: 30_000 }
  )
  if (movedPublishedIds.length) await queueMovedPlannedWorkouts(planOwnerId, movedPublishedIds)
  await processQueuedRemovals(queuedRemovals)
  await refreshStoredFuelingPlans(planOwnerId, movedDates, 'PlanArchitect')
  return result
})
