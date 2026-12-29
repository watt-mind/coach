import type { PlannedWorkout, Prisma, Workout } from '@prisma/client'
import { createError } from 'h3'
import { adaptiveSport } from '../../shared/adaptive-sports'
import { isMultisportPlan, isWholeSession, legSport, MULTISPORT } from '../../shared/multisport'
import { isPlannedNote } from '../../shared/planned-note'
import { sportProfileTypes } from '../../shared/ski-types'
import { raceFormat, raceSports, sportFamily } from '../../shared/sport-family'
import { prisma } from './db'
import { COMPLETED_WITHOUT_RECORDING, NOT_NOTE_WHERE, RACE_CATEGORIES } from './planned-sessions'
import { runSerializable } from './serializable-transaction'
import { lockUser, USER_LOCK_TRANSACTION } from './user-lock'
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
  Partial<Pick<Workout, 'isDuplicate' | 'rawJson' | 'distanceMeters'>>

type PlannedWorkoutMatch = Pick<
  PlannedWorkout,
  'id' | 'title' | 'type' | 'durationSec' | 'startTime' | 'date' | 'completed' | 'completionStatus'
>

export function workoutTypeMatchesPlan(workoutType: string, planType: string) {
  if (planType === workoutType) return true
  if (MULTISPORT.test(planType) && MULTISPORT.test(workoutType)) {
    const planned = raceFormat(planType)
    const recorded = raceFormat(workoutType)
    return !planned || !recorded || planned === recorded
  }
  // One leg alone does not complete it: see `linkLegsToMultisportPlan`.
  if (isWholeSession(planType) || isWholeSession(workoutType)) return false
  // A plan or an activity of the general type Ski matches every kind of skiing.
  const skiTypes = sportProfileTypes('Ski').map((type) => type.toLowerCase())
  if (planType === 'ski') return skiTypes.includes(workoutType)
  if (workoutType === 'ski') return skiTypes.includes(planType)
  const adaptive = adaptiveSport(workoutType)
  if (adaptive) return adaptive === adaptiveSport(planType)
  const family = sportFamily(workoutType)
  return family !== null && family === sportFamily(planType)
}

/** Only the athlete completes a session they skipped, by linking an activity to it by hand. */
const NOT_SKIPPED = {
  completionStatus: { not: 'SKIPPED' }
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

/**
 * When the activity started by the clock of the place where it was, written as UTC. Null if its
 * source does not say so.
 */
function startAtVenue(workout: { date: Date; rawJson?: unknown }): Date | null {
  const raw = workout.rawJson as Record<string, unknown> | null | undefined
  if (typeof raw?.start_date_local === 'string') {
    const wallTime = raw.start_date_local.match(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?/)?.[0]
    return wallTime ? new Date(`${wallTime}Z`) : null
  }
  const offsetSec = raw?.startTimeOffsetInSeconds
  return typeof offsetSec === 'number' ? new Date(workout.date.getTime() + offsetSec * 1000) : null
}

const isRace = (plan: { category?: string | null }) => RACE_CATEGORIES.includes(plan.category ?? '')

const MIN_RACE_SHARE = 0.5
/** Longer than anybody warms up on a race day: rather a race that was shortened or abandoned. */
const MAX_WARM_UP_SEC = 40 * 60
/** Who starts recording this close to the start is racing. */
const RACE_START_SEC = 10 * 60

/**
 * Whether the activity can only be a part of the planned race, as a warm-up is that the athlete
 * recorded on its own. A planned time can be a rough guess, so a matching distance is enough.
 */
function isTooShortForRace(
  workout: { durationSec: number | null; distanceMeters?: number | null },
  plan: Pick<PlannedWorkout, 'category' | 'durationSec' | 'distanceMeters'>
) {
  if (!isRace(plan) || !plan.durationSec || !workout.durationSec) return false
  if (workout.durationSec >= Math.min(plan.durationSec * MIN_RACE_SHARE, MAX_WARM_UP_SEC))
    return false
  if (!plan.distanceMeters || !workout.distanceMeters) return true
  return workout.distanceMeters < plan.distanceMeters * MIN_RACE_SHARE
}

/**
 * Whether the activity was done on the day of the plan. A race keeps the day of its venue, which can
 * differ from the day in the athlete's own time zone.
 */
function isOnPlanDay(
  workout: { date: Date; rawJson?: unknown },
  plan: { date: Date; category?: string | null },
  timezone: string
) {
  const planDay = formatDateUTC(plan.date, 'yyyy-MM-dd')
  if (formatUserDate(workout.date, timezone, 'yyyy-MM-dd') === planDay) return true
  const venueStart = isRace(plan) ? startAtVenue(workout) : null
  return venueStart !== null && formatDateUTC(venueStart, 'yyyy-MM-dd') === planDay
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
  const workoutType = (workout.type || '').toLowerCase()

  const matchesSport = (plan: Pick<PlannedWorkout, 'type' | 'title'>) => {
    const plannedType = (plan.type || '').toLowerCase()
    // A recording can be as unspecific as its plan: both of the type Other.
    if (plannedType === workoutType) return true
    const type = isMultisportPlan(plan)
      ? (raceFormat(plan.type) ?? raceFormat(plan.title) ?? 'multisport')
      : plannedType
    return workoutTypeMatchesPlan(workoutType, type)
  }

  const findCandidates = (where: Prisma.PlannedWorkoutWhereInput) =>
    prisma.plannedWorkout.findMany({
      where: {
        userId: workout.userId,
        ...where,
        OR: [{ completed: false }, COMPLETED_WITHOUT_RECORDING],
        ...NOT_SKIPPED
      },
      select: {
        id: true,
        title: true,
        type: true,
        category: true,
        durationSec: true,
        distanceMeters: true,
        startTime: true,
        date: true,
        completed: true,
        completionStatus: true
      }
    })

  const venueStart = startAtVenue(workout)
  const venueDateKey = venueStart && formatDateUTC(venueStart, 'yyyy-MM-dd')
  const racesAtVenue =
    venueDateKey && venueDateKey !== workoutDateKey
      ? (
          await findCandidates({
            date: new Date(`${venueDateKey}T00:00:00Z`),
            category: { in: RACE_CATEGORIES }
          })
        ).filter(matchesSport)
      : []
  // A race starts by the clock of its venue, also when that shows the same day as the one at home.
  const isAtVenue = (plan: { date: Date; category: string | null }) =>
    isRace(plan) && venueDateKey === formatDateUTC(plan.date, 'yyyy-MM-dd')
  const candidates = racesAtVenue.length
    ? racesAtVenue
    : (await findCandidates({ date: plannedDate })).filter((plan) => !isPlannedNote(plan))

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

  const matches = candidates
    .filter((plan) => plan.completed !== null && matchesSport(plan))
    .map((plan) => {
      const start = plan.startTime
        ? isAtVenue(plan)
          ? parseDateTimeInTimezone(plan.startTime, 'UTC', plan.date)
          : parseDateTimeInTimezone(plan.startTime, timezone, plannedDate)
        : null
      const recordedStart = isAtVenue(plan) ? venueStart! : workout.date
      return {
        plan,
        startDiff: start ? Math.abs(start.getTime() - recordedStart.getTime()) / 1000 : null,
        durationDiff: Math.abs((plan.durationSec ?? 0) - (workout.durationSec ?? 0))
      }
    })
    .filter(
      ({ plan, startDiff }) =>
        (startDiff !== null && startDiff <= RACE_START_SEC) || !isTooShortForRace(workout, plan)
    )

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
  if (!result.linked && result.reason === 'no_match') {
    return (await linkLegsToMultisportPlan(workout)) ?? result
  }
  if (result.linked || result.reason !== 'stale_match') return result

  // Another import may have taken the first choice while another session is still free, or the
  // activity itself was edited.
  const current = await prisma.workout.findFirst({
    where: { id: workout.id, userId: workout.userId },
    select: { date: true, type: true, durationSec: true, distanceMeters: true }
  })
  const second = await tryMatchingPlan({ ...workout, ...current })
  return !second.linked && second.reason === 'no_match' ? result : second
}

/** Between the end of one leg and the start of the next: transitions, and stops that a leg leaves out. */
const MAX_LEG_GAP_MS = 60 * 60 * 1000

const isRaceSport = (type?: string | null) => ['Swim', 'Ride', 'Run'].includes(legSport(type) ?? '')

type NearbyWorkout = Awaited<ReturnType<typeof findNearbyWorkouts>>[number]

/** A brick or relay can use any combination. */
function requiredLegSports({ type, title }: Pick<PlannedWorkout, 'type' | 'title'>) {
  const format = raceSports(type)
  const name = format ? type! : title
  // The type names the format, but often only the title says that others did the rest.
  if (/triathlon/i.test(name) && /relay/i.test(`${type} ${title}`)) return null
  return format ?? raceSports(title)
}

/** The activities of different sports done one after the other, of which this one is a part. */
function findLegsAround(workoutId: string, nearby: NearbyWorkout[]) {
  const self = nearby.find(({ id }) => id === workoutId)
  if (!self) return []
  const startOf = (w: NearbyWorkout) => w.date.getTime()
  const endOf = (w: NearbyWorkout) => startOf(w) + w.durationSec * 1000
  // Durations are rounded, and copies of a leg that are not merged yet overlap with it.
  const isAfter = (w: NearbyWorkout, earlier: NearbyWorkout) =>
    startOf(w) >= endOf(earlier) - 60 * 1000 && startOf(w) - endOf(earlier) <= MAX_LEG_GAP_MS
  const others = nearby
    .filter((w) => w !== self && !w.isDuplicate && isRaceSport(w.type))
    .sort((a, b) => startOf(a) - startOf(b))

  const legs = [self]
  for (const w of others) if (isAfter(w, legs.at(-1)!)) legs.push(w)
  for (const w of others.reverse()) if (isAfter(legs[0]!, w)) legs.unshift(w)
  return legs
}

function sumOfLegs(legs: NearbyWorkout[]) {
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
  return {
    durationSec: sum(legs.map(({ durationSec }) => durationSec)),
    distanceMeters: sum(legs.map(({ distanceMeters }) => distanceMeters ?? 0))
  }
}

/**
 * Completes a planned triathlon, duathlon or brick session with its separately recorded legs, once
 * the last of them is stored. All of them get the plan, so that it counts once and next to all legs.
 */
export async function linkLegsToMultisportPlan(workout: WorkoutForPlannedLink) {
  if (!isRaceSport(workout.type)) return null

  const dayMs = 24 * 60 * 60 * 1000
  const plans = (
    await prisma.plannedWorkout.findMany({
      where: {
        userId: workout.userId,
        date: {
          gte: new Date(workout.date.getTime() - 2 * dayMs),
          lte: new Date(workout.date.getTime() + dayMs)
        },
        ...NOT_SKIPPED
      },
      select: {
        id: true,
        title: true,
        type: true,
        category: true,
        durationSec: true,
        distanceMeters: true,
        date: true,
        completed: true,
        completedWorkouts: { where: { isDuplicate: false }, select: { id: true }, take: 1 }
      }
    })
  ).filter((plan) => !isPlannedNote(plan) && isMultisportPlan(plan))
  if (plans.length === 0) return null

  const nearby = await findNearbyWorkouts(prisma, workout.userId, workout.id)
  const legs = findLegsAround(workout.id, nearby)
  const isSettled = (w: { autoLinkDisabledAt: Date | null; plannedWorkoutId: string | null }) =>
    Boolean(w.autoLinkDisabledAt || w.plannedWorkoutId)
  if (legs.length < 2) return null
  const timezone = await getUserTimezone(workout.userId)
  function matchPlan() {
    for (const plan of plans) {
      const required = requiredLegSports(plan)
      const parts = required ? legs.filter((leg) => required.includes(legSport(leg.type)!)) : legs
      if (parts.length < 2 || !parts.some(({ id }) => id === workout.id)) continue
      if (parts.some((leg) => leg.autoLinkDisabledAt)) continue

      // A duathlon can already be complete when its second run arrives.
      const linkedPlanIds = new Set(parts.flatMap((leg) => leg.plannedWorkoutId ?? []))
      const isLaterLeg = linkedPlanIds.size === 1 && linkedPlanIds.has(plan.id)
      if (!isLaterLeg) {
        if (linkedPlanIds.size || (plan.completed && plan.completedWorkouts.length)) continue
        if (!isOnPlanDay(parts[0]!, plan, timezone)) continue
        const sports = new Set(parts.map((leg) => legSport(leg.type)))
        if (sports.size < (required?.length ?? 2)) continue
        // In a relay others do the rest.
        if (required && isTooShortForRace(sumOfLegs(parts), plan)) continue
      }
      const newLegs = isLaterLeg ? parts.filter(({ id }) => id === workout.id) : parts
      if (
        newLegs.some(
          (leg) => isSettled(leg) || deduplicationService.hasCopy(nearby, leg.id, isSettled)
        )
      )
        continue
      return { plan, isLaterLeg, legIds: newLegs.map(({ id }) => id) }
    }
  }
  const match = matchPlan()
  if (!match) return null
  const { plan, isLaterLeg, legIds } = match
  const linked = await runSerializable(async (tx) => {
    await lockUser(tx, workout.userId)
    const free = {
      id: { in: legIds },
      // What they were chosen by: an edit can have made one of them another activity.
      OR: legs
        .filter(({ id }) => legIds.includes(id))
        .map(({ id, date, type, durationSec }) => ({ id, date, type, durationSec })),
      userId: workout.userId,
      plannedWorkoutId: null,
      autoLinkDisabledAt: null,
      isDuplicate: false
    }
    const stored = await tx.workout.findMany({
      where: free,
      select: { id: true, plannedWorkoutId: true, manuallyEditedFields: true }
    })
    if (stored.length !== legIds.length) return false

    const { count } = await tx.plannedWorkout.updateMany({
      where: {
        id: plan.id,
        userId: workout.userId,
        date: plan.date,
        ...(isLaterLeg
          ? { completedWorkouts: { some: { isDuplicate: false } } }
          : plan.completed
            ? COMPLETED_WITHOUT_RECORDING
            : { completed: false }),
        ...NOT_NOTE_WHERE,
        ...NOT_SKIPPED
      },
      data: {
        completed: true,
        ...(plan.completed && !isLaterLeg && { completedManually: true }),
        completionStatus: 'COMPLETED'
      }
    })
    if (count !== 1) return false

    for (const leg of stored) {
      await tx.workout.update({
        where: { id: leg.id },
        data: { ...clearOrphanedLinkEdit(leg)?.data, plannedWorkoutId: plan.id }
      })
      await discardOtherAdherence(tx, leg.id, plan.id)
    }
    return true
  })
  if (!linked) return null

  for (const id of legIds) await publishLinkEvents(workout.userId, id, plan.id)
  return { linked: true as const, plannedWorkoutId: plan.id }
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
    await lockUser(tx, workout.userId)
    const currentWorkout = await tx.workout.findFirst({
      where: {
        id: workout.id,
        userId: workout.userId,
        date: workout.date,
        type: workout.type,
        durationSec: workout.durationSec
      },
      select: {
        plannedWorkoutId: true,
        manuallyEditedFields: true,
        autoLinkDisabledAt: true,
        isDuplicate: true
      }
    })

    // The activity may have been edited, unlinked or hidden as a duplicate since it was read.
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
        // What it was chosen by: after an edit, another session may be the right one.
        type: plannedWorkout.type,
        ...(isMultisportPlan(plannedWorkout) && { title: plannedWorkout.title }),
        durationSec: plannedWorkout.durationSec,
        startTime: plannedWorkout.startTime,
        ...(plannedWorkout.completed ? COMPLETED_WITHOUT_RECORDING : { completed: false }),
        ...NOT_NOTE_WHERE,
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
    await lockUser(tx, userId)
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
  }, USER_LOCK_TRANSACTION)

  if (linkedId && replacesPlan) await markAnalysesOutdatedByPlan([linkedId])
  if (linkedId) await publishLinkEvents(userId, linkedId, plannedWorkoutId)
}

/**
 * Throws unless the activity took place on the day of the plan, in the athlete's timezone or, for a
 * race, at its venue.
 */
export function assertSameDayAsPlan(
  workout: { date: Date; rawJson?: unknown },
  plannedWorkout: { date: Date; category?: string | null },
  timezone: string
) {
  if (!isOnPlanDay(workout, plannedWorkout, timezone)) {
    throw createError({
      statusCode: 400,
      message: 'Workout and planned workout must be on the same day to link.'
    })
  }
}

/** The same check for an entry logged by hand, given the date as it was entered. */
export function assertLoggedOnPlanDay(
  entry: { date: Date; entered: string },
  plannedWorkout: { date: Date },
  timezone: string | null
) {
  // Without a time zone, a time can be on the day before or after that of the athlete.
  const isZoneUnknown = !timezone && entry.entered.includes('T')
  const zones = isZoneUnknown ? ['UTC', 'Pacific/Kiritimati', 'Etc/GMT+12'] : [timezone || 'UTC']
  const zone = zones.find((candidate) => isOnPlanDay(entry, plannedWorkout, candidate))
  assertSameDayAsPlan(entry, plannedWorkout, zone ?? zones[0]!)
}

/** The athlete's time zone, or null when they have none and `timezone` is only the default. */
export async function getKnownTimezone(userId: string, timezone: string): Promise<string | null> {
  if (timezone !== 'UTC') return timezone
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } })
  return user?.timezone || null
}

/**
 * The visible workout that stands for an activity: itself, unless it was merged into another one,
 * for example after the page with the link button was opened.
 */
export async function findVisibleWorkout(tx: Prisma.TransactionClient, workout: Workout) {
  if (!workout.isDuplicate) return workout
  const visibleId = await findStoredPrimary(tx, workout.id)
  const visible =
    visibleId && (await tx.workout.findFirst({ where: { id: visibleId, userId: workout.userId } }))
  if (!visible) {
    throw createError({
      statusCode: 409,
      message: 'This activity was merged into another one. Reload the page and try again.'
    })
  }
  return visible
}

/**
 * Links an activity by hand and completes its planned workout. The one it was linked to before is
 * planned again when no other activity completes it. Call it in a serializable transaction that
 * called `lockUser` first, with the activity as that transaction read it, so that overlapping links
 * cannot miss each other.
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

/**
 * Takes an activity off its plan, keeps automatic matching from linking it again, and plans the
 * session again when no other activity completes it. Call it in a transaction that called
 * `lockUser` first and locked the activity. Returns the activities that lost the link.
 */
export async function unlinkFromPlan(
  tx: Prisma.TransactionClient,
  workout: Pick<Workout, 'id' | 'userId' | 'duplicateOf'>,
  plannedWorkoutId: string
) {
  const { id: workoutId, userId } = workout
  const autoLinkDisabledAt = new Date()
  await tx.workout.update({
    where: { id: workoutId },
    data: { plannedWorkoutId: null, autoLinkDisabledAt }
  })

  // Merged copies are the same activity: they must not bring the link back
  const copies = { userId, OR: mergedCopies(workout), id: { not: workoutId } }
  const linkedCopies = await tx.workout.findMany({
    where: { ...copies, plannedWorkoutId },
    select: { id: true }
  })
  await tx.workout.updateMany({
    where: { ...copies, plannedWorkoutId },
    data: { plannedWorkoutId: null }
  })
  await tx.workout.updateMany({ where: copies, data: { autoLinkDisabledAt } })

  // The comparison with the plan goes with the link
  await tx.planAdherence.deleteMany({ where: { workoutId, plannedWorkoutId } })

  await resetPlanWithoutActivities(tx, plannedWorkoutId)
  return [workoutId, ...linkedCopies.map(({ id }) => id)]
}

/**
 * After the athlete moved an activity from `from` to another day: it no longer completes the plan
 * of its old day. A link that was across days before stays, and so does the leg of a race that went
 * on after midnight. Call it in the transaction that saves the new date, which has to call `lockUser`
 * first. Returns the plan that lost the activity, for `publishLinkEvents` after the commit.
 * `rawJsonBefore` is needed when the save replaced the data of the provider, which has the start
 * at the venue.
 */
export async function unlinkMovedWorkout(
  tx: Prisma.TransactionClient,
  userId: string,
  workoutId: string,
  from: Date,
  timezone: string,
  rawJsonBefore?: unknown
): Promise<string | null> {
  await tx.$queryRaw`SELECT "id" FROM "Workout" WHERE "id" = ${workoutId} FOR UPDATE`
  const workout = await tx.workout.findFirst({
    where: { id: workoutId, userId, isDuplicate: false },
    include: { plannedWorkout: { select: { id: true, date: true, category: true } } }
  })
  const plan = workout?.plannedWorkout
  if (!plan) return null

  const venueStart = startAtVenue({ date: from, rawJson: rawJsonBefore ?? workout.rawJson })
  // A provider can correct the time zone of the venue together with the start
  const correctedStart = rawJsonBefore === undefined ? null : startAtVenue(workout)
  const isOnDay = (date: Date, day = plan.date) => {
    const [start, startedAt] =
      correctedStart && date === workout.date ? [correctedStart, date] : [venueStart, from]
    return isOnPlanDay(
      {
        date,
        rawJson: start && {
          startTimeOffsetInSeconds: (start.getTime() - startedAt.getTime()) / 1000
        }
      },
      { ...plan, date: day },
      timezone
    )
  }
  if (!isOnDay(from) || isOnDay(workout.date)) return null
  // Plan dates are UTC midnights, so this is the next day also when the clocks change
  if (isOnDay(workout.date, new Date(plan.date.getTime() + 24 * 60 * 60 * 1000))) {
    const otherLegs = await tx.workout.count({
      where: { plannedWorkoutId: plan.id, isDuplicate: false, id: { not: workoutId } }
    })
    if (otherLegs > 0) return null
  }

  await unlinkFromPlan(tx, workout, plan.id)
  return plan.id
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
    return
  }
  // A serializable link that waits for the athlete lock counts from an older snapshot and could
  // still see the activity that is gone. Writing the plan makes it start again.
  await tx.$queryRaw`UPDATE "PlannedWorkout" SET "completed" = "completed" WHERE "id" = ${plannedWorkoutId}`
}
