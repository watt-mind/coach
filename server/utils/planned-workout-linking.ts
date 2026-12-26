import type { PlannedWorkout, Prisma, Workout } from '@prisma/client'
import { createError } from 'h3'
import { sportProfileTypes } from '../../shared/ski-types'
import { sportFamily } from '../../shared/sport-family'
import { prisma } from './db'
import { runSerializable } from './serializable-transaction'
import { formatDateUTC, formatUserDate, getUserTimezone, parseDateTimeInTimezone } from './date'
import { publishActivityEvent } from './activity-realtime'
import { markAnalysesOutdatedByPlan } from './workout-analysis-result'
import {
  DEDUPLICATE_WORKOUT_SELECT,
  deduplicationService,
  findStoredPrimary
} from './services/deduplicationService'

type WorkoutForPlannedLink = Pick<
  Workout,
  'id' | 'userId' | 'date' | 'type' | 'durationSec' | 'plannedWorkoutId' | 'autoLinkDisabledAt'
> &
  Partial<Pick<Workout, 'isDuplicate'>>

type PlannedWorkoutMatch = Pick<
  PlannedWorkout,
  'id' | 'title' | 'type' | 'durationSec' | 'date' | 'completed' | 'completionStatus'
>

export function workoutTypeMatchesPlan(workoutType: string, planType: string) {
  if (planType === workoutType) return true
  // A plan or an activity of the general type Ski matches every kind of skiing.
  const skiTypes = sportProfileTypes('Ski').map((type) => type.toLowerCase())
  if (planType === 'ski') return skiTypes.includes(workoutType)
  if (workoutType === 'ski') return skiTypes.includes(planType)
  const family = sportFamily(workoutType)
  return family !== null && family === sportFamily(planType)
}

/** Only the athlete completes a session they skipped, by linking an activity to it by hand. */
const NOT_SKIPPED = {
  completionStatus: { not: 'SKIPPED' }
} satisfies Prisma.PlannedWorkoutWhereInput

// A reopened plan may still have the recording from its previous date.
const COMPLETED_WITHOUT_RECORDING = {
  completed: true,
  completedWorkouts: { none: { isDuplicate: false } }
} satisfies Prisma.PlannedWorkoutWhereInput

// Deleting a plan clears the foreign key but leaves the edit list intact. Remove only
// the obsolete marker, and only if neither the link nor the other edits changed.
function clearOrphanedLinkEdit(
  workout?: Pick<Workout, 'plannedWorkoutId' | 'manuallyEditedFields'> | null
) {
  const fields = workout?.manuallyEditedFields
  if (workout?.plannedWorkoutId || !fields?.includes('plannedWorkoutId')) return null
  return {
    where: { plannedWorkoutId: null, manuallyEditedFields: { equals: fields } },
    data: { manuallyEditedFields: fields.filter((field) => field !== 'plannedWorkoutId') }
  }
}

const COPY_SEARCH_WINDOW_MS = 24 * 60 * 60 * 1000

/** The merged copies of an activity, seen from any one of them. */
function mergedCopies(workout: Pick<Workout, 'id' | 'duplicateOf'>): Prisma.WorkoutWhereInput[] {
  return [
    { duplicateOf: workout.id },
    ...(workout.duplicateOf
      ? [{ id: workout.duplicateOf }, { duplicateOf: workout.duplicateOf }]
      : [])
  ]
}

/** The activities around this one, for `deduplicationService.hasCopy`. */
async function findNearbyWorkouts(db: Prisma.TransactionClient, userId: string, workoutId: string) {
  const workout = await db.workout.findFirst({
    where: { id: workoutId, userId },
    select: { id: true, date: true, duplicateOf: true }
  })
  if (!workout) return []

  const time = workout.date.getTime()
  return db.workout.findMany({
    where: {
      userId,
      OR: [
        {
          date: {
            gte: new Date(time - COPY_SEARCH_WINDOW_MS),
            lte: new Date(time + COPY_SEARCH_WINDOW_MS)
          }
        },
        ...mergedCopies(workout)
      ]
    },
    select: { ...DEDUPLICATE_WORKOUT_SELECT, rawJson: true },
    // Groups depend on the order: use the one of the deduplication task.
    orderBy: { date: 'desc' }
  })
}

/** Whether the athlete unlinked another copy of this activity, merged with it already or not. */
async function hasUnlinkedCopy(db: Prisma.TransactionClient, userId: string, workoutId: string) {
  return deduplicationService.hasUnlinkedCopy(
    await findNearbyWorkouts(db, userId, workoutId),
    workoutId
  )
}

/** Linking by hand also lifts an earlier unlink from merged copies of the activity. */
export async function allowAutoLinkForCopies(
  db: Prisma.TransactionClient,
  userId: string,
  workout: Pick<Workout, 'id' | 'duplicateOf'>
) {
  await db.workout.updateMany({
    where: { userId, OR: mergedCopies(workout) },
    data: { autoLinkDisabledAt: null }
  })
}

/** An adherence analysis compares with one plan: it goes when the activity gets another. */
async function discardOtherAdherence(
  db: Prisma.TransactionClient,
  workoutId: string,
  plannedWorkoutId: string
) {
  await db.planAdherence.deleteMany({
    where: { workoutId, plannedWorkoutId: { not: plannedWorkoutId } }
  })
}

export async function publishLinkEvents(
  userId: string,
  workoutId: string,
  plannedWorkoutId: string
) {
  await Promise.all([
    publishActivityEvent(userId, {
      scope: 'calendar',
      entityType: 'workout',
      entityId: workoutId,
      reason: 'updated'
    }),
    publishActivityEvent(userId, {
      scope: 'calendar',
      entityType: 'planned_workout',
      entityId: plannedWorkoutId,
      reason: 'updated'
    })
  ])
}

export async function findMatchingPlannedWorkoutForWorkout(
  workout: WorkoutForPlannedLink
): Promise<PlannedWorkoutMatch | null> {
  if (workout.plannedWorkoutId || workout.autoLinkDisabledAt) {
    return null
  }

  const timezone = await getUserTimezone(workout.userId)
  const workoutDateKey = formatUserDate(workout.date, timezone, 'yyyy-MM-dd')
  const plannedDate = new Date(`${workoutDateKey}T00:00:00Z`)

  const candidates = await prisma.plannedWorkout.findMany({
    where: {
      userId: workout.userId,
      date: plannedDate,
      OR: [{ completed: false }, COMPLETED_WITHOUT_RECORDING],
      ...NOT_SKIPPED
    },
    select: {
      id: true,
      title: true,
      type: true,
      durationSec: true,
      startTime: true,
      date: true,
      completed: true,
      completionStatus: true
    }
  })

  if (candidates.length === 0) {
    return null
  }

  // After reading the plans, so that a plan reopened by an unlink is never seen without it.
  // Imports link before copies are merged: a second copy must not complete another plan of the day.
  const nearby = await findNearbyWorkouts(prisma, workout.userId, workout.id)
  const hasSettledCopy = deduplicationService.hasCopy(
    nearby,
    workout.id,
    (copy) => copy.autoLinkDisabledAt || (copy.plannedWorkoutId && !copy.isDuplicate)
  )
  if (hasSettledCopy) {
    return null
  }

  const workoutType = (workout.type || '').toLowerCase()

  const matches = candidates
    .filter(
      (plan) =>
        plan.completed !== null &&
        workoutTypeMatchesPlan(workoutType, (plan.type || '').toLowerCase())
    )
    .map((plan) => {
      const start = plan.startTime
        ? parseDateTimeInTimezone(plan.startTime, timezone, plannedDate)
        : null
      return {
        plan,
        startDiff: start ? Math.abs(start.getTime() - workout.date.getTime()) / 1000 : null,
        durationDiff: Math.abs((plan.durationSec ?? 0) - (workout.durationSec ?? 0))
      }
    })

  function closestByDuration(options: typeof matches) {
    options.sort((a, b) => a.durationDiff - b.durationDiff)
    const best = options[0]
    if (!best || !options.every((option) => option.startDiff !== null)) return best?.plan ?? null

    const tolerance = Math.min(300, workout.durationSec * 0.1)
    const tied = options.filter((option) => option.durationDiff <= best.durationDiff + tolerance)
    return tied.reduce((a, b) => (b.startDiff! < a.startDiff! ? b : a), best).plan
  }

  const open = matches.filter(({ plan }) => !plan.completed)
  const bestOpen = closestByDuration(open)
  const hour = 3600
  // Only a recording close to a specific completed session can displace an open plan.
  if (open.some(({ startDiff }) => startDiff === null || startDiff <= 3 * hour)) {
    return bestOpen
  }

  const completed = matches.filter(({ plan, durationDiff, startDiff }) => {
    if (!plan.completed || !plan.durationSec || durationDiff > plan.durationSec * 0.3) return false
    return open.length
      ? startDiff !== null && startDiff <= hour
      : startDiff === null || startDiff <= 3 * hour
  })
  return closestByDuration(completed) ?? bestOpen
}

export async function linkWorkoutToMatchingPlannedWorkout(workout: WorkoutForPlannedLink) {
  const result = await tryMatchingPlan(workout)
  if (result.linked || result.reason !== 'stale_match') return result

  // Another import may have taken the first choice while another session is still free.
  const second = await tryMatchingPlan(workout)
  return !second.linked && second.reason === 'no_match' ? result : second
}

async function tryMatchingPlan(workout: WorkoutForPlannedLink) {
  if (workout.plannedWorkoutId) {
    return { linked: false, reason: 'already_linked' as const }
  }
  // The visible copy completes the plan of an activity.
  if (workout.isDuplicate) {
    return { linked: false, reason: 'duplicate' as const }
  }

  const plannedWorkout = await findMatchingPlannedWorkoutForWorkout(workout)
  if (!plannedWorkout) {
    return { linked: false, reason: 'no_match' as const }
  }

  // Two simultaneous imports can both see a completed plan without a recording.
  // On a conflict, retry the availability checks with a fresh snapshot.
  const linked = await runSerializable(async (tx) => {
    const currentWorkout = await tx.workout.findFirst({
      where: {
        id: workout.id,
        userId: workout.userId,
        date: workout.date
      },
      select: {
        plannedWorkoutId: true,
        manuallyEditedFields: true,
        autoLinkDisabledAt: true,
        isDuplicate: true
      }
    })

    // The activity may have been unlinked or hidden as a duplicate since it was read.
    if (
      !currentWorkout ||
      currentWorkout.plannedWorkoutId ||
      currentWorkout.autoLinkDisabledAt ||
      currentWorkout.isDuplicate
    ) {
      return false
    }

    const plannedUpdate = await tx.plannedWorkout.updateMany({
      where: {
        id: plannedWorkout.id,
        userId: workout.userId,
        date: plannedWorkout.date,
        ...(plannedWorkout.completed ? COMPLETED_WITHOUT_RECORDING : { completed: false }),
        ...NOT_SKIPPED
      },
      data: {
        completed: true,
        // A plan already complete without a recording may predate the manual flag.
        ...(plannedWorkout.completed && { completedManually: true }),
        completionStatus: 'COMPLETED'
      }
    })

    if (plannedUpdate.count !== 1) {
      return false
    }

    const cleanup = clearOrphanedLinkEdit(currentWorkout)
    const workoutUpdate = await tx.workout.updateMany({
      where: {
        ...cleanup?.where,
        id: workout.id,
        date: workout.date,
        userId: workout.userId,
        plannedWorkoutId: null,
        autoLinkDisabledAt: null,
        isDuplicate: false
      },
      data: {
        ...cleanup?.data,
        plannedWorkoutId: plannedWorkout.id
      }
    })

    if (workoutUpdate.count !== 1) {
      throw new Error(
        `Failed to link workout ${workout.id} to planned workout ${plannedWorkout.id}`
      )
    }
    await discardOtherAdherence(tx, workout.id, plannedWorkout.id)

    return true
  })

  if (!linked) {
    return { linked: false, reason: 'stale_match' as const, plannedWorkoutId: plannedWorkout.id }
  }

  await publishLinkEvents(workout.userId, workout.id, plannedWorkout.id)

  return { linked: true as const, plannedWorkoutId: plannedWorkout.id }
}

/**
 * Links an activity to the plan its provider reports it as paired with, unless the athlete
 * unlinked the activity or a copy of it, or skipped the plan: Intervals.icu also pairs by itself, by
 * day and sport, and does not say which pairs the athlete chose. The pair of a hidden duplicate goes
 * to the visible copy if that has no plan yet. Call it after the activity is saved.
 */
export async function linkWorkoutToPairedPlannedWorkout(
  userId: string,
  workoutId: string,
  plannedWorkoutId: string
) {
  let replacesPlan = false
  const linkedId = await prisma.$transaction(async (tx) => {
    replacesPlan = false
    if (await hasUnlinkedCopy(tx, userId, workoutId)) return null

    const plan = await tx.plannedWorkout.findUnique({
      where: { id: plannedWorkoutId },
      select: { completionStatus: true }
    })
    if (!plan || plan.completionStatus === 'SKIPPED') return null

    const current = await tx.workout.findFirst({
      where: { id: workoutId, userId },
      select: { plannedWorkoutId: true, isDuplicate: true, manuallyEditedFields: true }
    })
    const targetId = current?.isDuplicate ? await findStoredPrimary(tx, workoutId) : workoutId
    if (!targetId) return null
    const target = current?.isDuplicate
      ? await tx.workout.findFirst({
          where: { id: targetId, userId },
          select: { plannedWorkoutId: true, manuallyEditedFields: true }
        })
      : current
    const cleanup = clearOrphanedLinkEdit(target)

    const workoutUpdate = await tx.workout.updateMany({
      where: {
        id: targetId,
        userId,
        autoLinkDisabledAt: null,
        isDuplicate: false,
        ...(cleanup?.where ?? { NOT: { manuallyEditedFields: { has: 'plannedWorkoutId' } } }),
        ...(current?.isDuplicate ? { plannedWorkoutId: null } : {})
      },
      data: { plannedWorkoutId, ...cleanup?.data }
    })
    if (workoutUpdate.count !== 1) return null
    await discardOtherAdherence(tx, targetId, plannedWorkoutId)

    await completeLinkedPlan(tx, plannedWorkoutId)
    if (!current?.isDuplicate && current?.plannedWorkoutId !== plannedWorkoutId) {
      await resetPlanWithoutActivities(tx, current?.plannedWorkoutId)
      replacesPlan = Boolean(current?.plannedWorkoutId)
    }
    return targetId
  })

  if (linkedId && replacesPlan) await markAnalysesOutdatedByPlan([linkedId])
  if (linkedId) await publishLinkEvents(userId, linkedId, plannedWorkoutId)
}

/** Throws unless the activity took place on the day of the plan, in the athlete's timezone. */
export function assertSameDayAsPlan(
  workout: { date: Date },
  plannedWorkout: { date: Date },
  timezone: string
) {
  if (
    formatUserDate(workout.date, timezone, 'yyyy-MM-dd') !==
    formatDateUTC(plannedWorkout.date, 'yyyy-MM-dd')
  ) {
    throw createError({
      statusCode: 400,
      message: 'Workout and planned workout must be on the same day to link.'
    })
  }
}

/**
 * Links an activity by hand and completes its planned workout. The one it was linked to before is
 * planned again when no other activity completes it. Call it in a serializable transaction, with
 * the activity as that transaction read it, so that overlapping links cannot miss each other.
 */
export async function linkWorkoutToPlannedWorkout(
  tx: Prisma.TransactionClient,
  workout: Pick<
    Workout,
    'id' | 'userId' | 'duplicateOf' | 'plannedWorkoutId' | 'manuallyEditedFields'
  >,
  plannedWorkoutId: string
) {
  const updatedWorkout = await tx.workout.update({
    where: { id: workout.id },
    data: {
      plannedWorkoutId,
      autoLinkDisabledAt: null,
      manuallyEditedFields: [
        ...new Set([...(workout.manuallyEditedFields ?? []), 'plannedWorkoutId'])
      ]
    }
  })
  await allowAutoLinkForCopies(tx, workout.userId, workout)
  await discardOtherAdherence(tx, workout.id, plannedWorkoutId)
  // A hidden copy that takes the place of this one later must not bring its older plan back. One
  // without a plan stays so: separated again, it must not complete a plan it was never linked to.
  const hiddenCopies = {
    userId: workout.userId,
    isDuplicate: true,
    plannedWorkoutId: { not: null },
    OR: mergedCopies(workout)
  }
  await tx.workout.updateMany({ where: hiddenCopies, data: { plannedWorkoutId } })
  await tx.planAdherence.deleteMany({
    where: { workout: hiddenCopies, plannedWorkoutId: { not: plannedWorkoutId } }
  })
  const plannedWorkout = await tx.plannedWorkout.update({
    where: { id: plannedWorkoutId },
    data: { completed: true, completionStatus: 'COMPLETED' }
  })
  if (workout.plannedWorkoutId !== plannedWorkoutId) {
    await resetPlanWithoutActivities(tx, workout.plannedWorkoutId)
  }
  return { workout: updatedWorkout, plannedWorkout }
}

/** Completes the plan of an activity that duplicate handling linked or made visible again. */
export async function completeLinkedPlan(
  tx: Prisma.TransactionClient,
  plannedWorkoutId: string | null | undefined
) {
  if (!plannedWorkoutId) return
  await tx.plannedWorkout.updateMany({
    where: { id: plannedWorkoutId, ...NOT_SKIPPED },
    data: { completed: true, completionStatus: 'COMPLETED' }
  })
}

/**
 * After an activity is deleted or linked elsewhere, puts its planned workout back to pending unless
 * another activity still completes it or the athlete skipped it. Call it in the transaction that changes the activity, after
 * the change.
 */
export async function resetPlanWithoutActivities(
  tx: Prisma.TransactionClient,
  plannedWorkoutId: string | null | undefined
) {
  if (!plannedWorkoutId) return

  // Two activities of one plan can be deleted at once: the count below must see the other.
  const plans = await tx.$queryRaw<
    { completionStatus: string | null; completedManually: boolean | null }[]
  >`SELECT "completionStatus", "completedManually" FROM "PlannedWorkout" WHERE "id" = ${plannedWorkoutId} FOR UPDATE`
  if (plans?.[0]?.completionStatus === 'SKIPPED' || plans?.[0]?.completedManually) return
  const otherLinkedWorkouts = await tx.workout.count({
    // Merged-away duplicates keep their link but must not count as completions.
    where: { plannedWorkoutId, isDuplicate: false }
  })

  if (otherLinkedWorkouts === 0) {
    await tx.plannedWorkout.update({
      where: { id: plannedWorkoutId },
      data: { completed: false, completionStatus: 'PENDING' }
    })
  }
}
