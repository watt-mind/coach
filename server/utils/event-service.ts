import type { Event, Prisma } from '@prisma/client'
import { publishActivityEvent } from './activity-realtime'
import { prisma } from './db'
import { keepGoalDeadlines } from './goal-deadlines'
import { isIntervalsEventId } from './intervals'
import { syncEventToIntervals } from './intervals-sync'
import { refreshStoredFuelingPlans } from './nutrition/refresh-stored-fueling'
import { NOT_COMPLETED } from './plan-logic'
import { processQueuedRemovals, updateWorkoutOfRace } from './planned-workout-service'
import { clearNewRaceDays } from './race-day-sessions'
import { eventRepository } from './repositories/eventRepository'
import { lockUser, USER_LOCK_TRANSACTION } from './user-lock'

type EventInput = Omit<Prisma.EventUncheckedCreateInput, 'id' | 'userId' | 'goals'> & {
  date: Date
  goalIds?: string[]
}

/** Runs with the athlete locked, before the write. When it throws, nothing is saved. */
type WriteCheck = (tx: Prisma.TransactionClient) => Promise<unknown>

async function hasIntervals(userId: string, db: Prisma.TransactionClient = prisma) {
  return Boolean(await db.integration.findFirst({ where: { userId, provider: 'intervals' } }))
}

/** Sends a saved event to Intervals.icu, unless it stays in Coach Watts only. */
async function publishEvent(userId: string, event: Event, operation: 'CREATE' | 'UPDATE') {
  if (event.syncStatus !== 'PENDING') return event
  const { synced } = await syncEventToIntervals(operation, event, userId)
  if (!synced) return event
  return (await prisma.event.findUnique({ where: { id: event.id } })) ?? event
}

/**
 * Moving workouts locks them before their races, so changing a race waits for its workout first.
 * In the other order, the two could block each other.
 */
async function lockWorkoutOfRace(
  tx: Prisma.TransactionClient,
  userId: string,
  race: Pick<Event, 'userId' | 'source' | 'externalId'> | null
) {
  if (race?.userId !== userId || race.source !== 'intervals' || !race.externalId) return
  await tx.$queryRaw`
    SELECT "id" FROM "PlannedWorkout"
    WHERE "userId" = ${userId} AND "externalId" = ${race.externalId} ORDER BY "id" FOR UPDATE`
}

/** `raceDays` are those of the event itself, which are fueled for it also without a workout. */
async function calendarChanged(userId: string, workoutDays: Date[], raceDays: Date[]) {
  // Also without a workout on the calendar: countdowns and open sessions show the race
  await publishActivityEvent(userId, {
    scope: 'calendar',
    entityType: 'bulk',
    reason: 'bulk_changed'
  })
  await refreshStoredFuelingPlans(userId, [...workoutDays, ...raceDays], 'EventChange')
}

/**
 * Answers a creation that was sent again after a lost answer. The athlete may have corrected the
 * form since, which changes the event, unless it was changed elsewhere after it was created.
 */
async function repeatCreation(userId: string, id: string, input: EventInput) {
  const stored = await prisma.event.findUnique({
    where: { id },
    include: { goals: { select: { id: true } } }
  })
  if (!stored || stored.userId !== userId) {
    throw new Error('Not authorized to update this event')
  }
  const { goals, ...event } = stored
  const { goalIds, ...fields } = input
  const plain = (value: unknown) => JSON.stringify(value || null)
  const isSame =
    Object.entries(fields).every(
      ([key, value]) => plain(value) === plain(event[key as keyof Event])
    ) &&
    // A client that sends no goals does not know about them.
    (!goalIds || plain([...new Set(goalIds)].sort()) === plain(goals.map((goal) => goal.id).sort()))
  if (isSame) return publishEvent(userId, event, 'CREATE')

  // Publishing keeps `updatedAt`, so an event that nobody changed still has both times equal.
  return updateEventForUser(userId, id, input, event.createdAt)
}

/**
 * Creates an event. With an `id` chosen by the form, sending it again after a lost answer finds
 * the event that was already created instead of adding another one.
 */
export async function createEventForUser(
  userId: string,
  input: EventInput,
  id?: string,
  check?: WriteCheck
) {
  if (id && (await prisma.event.findUnique({ where: { id }, select: { id: true } }))) {
    return repeatCreation(userId, id, input)
  }

  let creation: Awaited<ReturnType<typeof createEventInTransaction>>
  try {
    creation = await prisma.$transaction(async (tx) => {
      if (check) {
        await lockUser(tx, userId)
        await check(tx)
      }
      return createEventInTransaction(tx, userId, input, id)
    }, USER_LOCK_TRANSACTION)
  } catch (error: any) {
    // The same request arrived twice at once.
    if (!id || error?.code !== 'P2002') throw error
    return repeatCreation(userId, id, input)
  }
  return creation.finish()
}

/** Creates an event in the caller's transaction, which has to call `finish` once it is committed. */
export async function createEventInTransaction(
  tx: Prisma.TransactionClient,
  userId: string,
  input: EventInput,
  id?: string
) {
  const data = {
    ...input,
    ...(id && { id }),
    syncStatus: (await hasIntervals(userId, tx)) ? 'PENDING' : 'LOCAL_ONLY'
  }
  const created: Event = await keepGoalDeadlines(
    userId,
    null,
    () => eventRepository.create(userId, data, tx),
    tx,
    input.goalIds
  )
  const cleared = await clearNewRaceDays(tx, userId, null, created)
  return {
    created,
    finish: async () => {
      await calendarChanged(userId, cleared.dates, [created.date])
      await processQueuedRemovals(cleared.queuedRemovals)
      return publishEvent(userId, created, 'CREATE')
    }
  }
}

type UpdateOptions = { publish?: boolean; check?: WriteCheck }

/**
 * Changes an event together with everything that follows it: the goal and plan deadlines, and the
 * workout on the calendar of an imported race. With `seenAt`, an event changed since is refused.
 * Without `publish`, Intervals.icu does not hear of the change.
 */
export async function updateEventForUser(
  userId: string,
  id: string,
  input: Partial<EventInput>,
  seenAt?: Date,
  options: UpdateOptions = {}
) {
  const finish = await prisma.$transaction(
    (tx) => updateEventInTransaction(tx, userId, id, input, seenAt, options),
    USER_LOCK_TRANSACTION
  )
  return finish()
}

/**
 * `updateEventForUser` as a part of the caller's transaction, which has to call the returned
 * function once it is committed.
 */
export async function updateEventInTransaction(
  tx: Prisma.TransactionClient,
  userId: string,
  id: string,
  input: Partial<EventInput>,
  seenAt?: Date,
  { publish = true, check }: UpdateOptions = {}
) {
  const isConnected = await hasIntervals(userId, tx)
  await lockUser(tx, userId)
  await lockWorkoutOfRace(tx, userId, await tx.event.findUnique({ where: { id } }))
  await check?.(tx)
  // Read after the lock, which may have waited for another change of the race.
  const before = await tx.event.findUnique({ where: { id } })
  // A race from another source, such as the public catalog, keeps its identity there. One from
  // Intervals.icu waits also without a connection: importing it again must not undo the edit.
  const isPublishable = before?.source ? before.source === 'intervals' : isConnected
  const data = {
    ...input,
    ...(publish && { syncStatus: isPublishable ? 'PENDING' : 'LOCAL_ONLY' })
  }
  const updated = await keepGoalDeadlines(
    userId,
    { id },
    () => eventRepository.update(id, userId, data, { tx, seenAt }),
    tx,
    input.goalIds
  )
  const changedDays = before ? await updateWorkoutOfRace(tx, userId, before, updated) : []
  const cleared = await clearNewRaceDays(tx, userId, before, updated)

  return async () => {
    await calendarChanged(
      userId,
      [...changedDays, ...cleared.dates],
      [before, updated].flatMap((event) => event?.date ?? [])
    )
    await processQueuedRemovals(cleared.queuedRemovals)
    if (!publish) return updated
    return publishEvent(
      userId,
      updated,
      isIntervalsEventId(updated.externalId) ? 'UPDATE' : 'CREATE'
    )
  }
}

/** Deletes an event, and the workout on the calendar of an imported race unless it was done. */
export async function deleteEventForUser(userId: string, event: Event) {
  const isImported = event.source === 'intervals' && Boolean(event.externalId)
  // A failed removal is queued.
  if (isImported) await syncEventToIntervals('DELETE', event, userId)

  const removedDays = await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId)
    await lockWorkoutOfRace(tx, userId, event)
    await keepGoalDeadlines(
      userId,
      { id: event.id },
      () => eventRepository.delete(event.id, userId, tx),
      tx
    )
    if (!isImported) return []
    const where = { userId, externalId: event.externalId!, ...NOT_COMPLETED }
    const workouts = await tx.plannedWorkout.findMany({ where, select: { date: true } })
    await tx.plannedWorkout.deleteMany({ where })
    return workouts.map(({ date }) => date)
  }, USER_LOCK_TRANSACTION)
  await calendarChanged(userId, removedDays, [event.date])
}
