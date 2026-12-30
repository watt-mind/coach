import { createHash, randomUUID } from 'node:crypto'
import type { Event, PlannedWorkout, Prisma, SyncQueue } from '@prisma/client'
import { createError } from 'h3'
import { z } from 'zod'
import { prisma } from './db'
import { startsWithImpossibleDay } from './date'
import { getDefaultWorkoutStartTime, resolveNewWorkoutStartTime } from './default-start-time'
import { cleanIntervalsDescription, isIntervalsEventId } from './intervals'
import { keepGoalDeadlines } from './goal-deadlines'
import {
  NO_INTEGRATION_ERROR,
  processSyncQueueItem,
  queueSyncOperation,
  removeReplacedPlannedWorkoutsFromIntervals,
  syncPlannedWorkoutToIntervals
} from './intervals-sync'
import {
  eventAccount,
  findEventToAdopt,
  getPublishedEventId,
  isHeldBySkip,
  PUBLISHED_EVENT_TARGETS
} from './published-event'
import { publishActivityEvent } from './activity-realtime'
import { hiddenWorkout } from './hidden-workout'
import { discardAdherenceIfReplanned } from './outdated-adherence'
import { normalizeStartTime } from './planned-start-time'
import { scheduledDurationSec } from './scheduled-duration'
import { hasNoDuration } from './planned-workout-kind'
import { loadRaceFilters, RACE_CATEGORIES } from './planned-sessions'
import { clearNewRaceDays } from './race-day-sessions'
import { assertSessionAction } from './planned-session-action'
import { reopenIfSkipped, trainingWeekAfterMove } from './planned-workout-move'
import { athleteTakeoverFields } from './planned-workout-takeover'
import {
  COMPLETION_FIELDS,
  deletePlannedWorkoutsAndQueueRemovals,
  isCompletedPlannedWorkout
} from './published-event-removal'
import { dispatchTask } from './task-dispatcher'
import { NOT_COMPLETED } from './plan-logic'
import { ENDED_WEEK_STATUS } from './plans/draft-preview'
import {
  buildStructureClearFields,
  buildStructureEditFields,
  NO_GENERATION_SETTINGS,
  getStructuredWorkoutStepDurationSec,
  hasOnlySteps,
  scaleStructureToDuration
} from './planned-workout-structure-sync'
import {
  findActiveStructureGenerationRun,
  isBeingAdjusted,
  RUNNING_ADJUSTMENTS,
  supersedeActiveStructureGenerationRuns
} from './structure-generation-run'
import { resolvePreservedPlannedDurationSec } from './planned-workout-manual-structure-edit'
import { restartStructureGeneration } from './planned-workout-structure-trigger'
import {
  computeStructuredWorkoutMetrics,
  hasRenderableStructure,
  isStrengthRoutine
} from './structured-workout-persistence'
import { isWithinWorkoutLimit } from '../../shared/workout-limits'
import { isPlannedNote } from '../../shared/planned-note'
import { withIndoorFtp } from '../../shared/indoor-ftp'
import { isMovedToOtherSport, namedWorkoutSport } from '../../shared/workout-support-matrix'
import { eventRepository } from './repositories/eventRepository'
import {
  plannedWorkoutRepository,
  type CurrentSession
} from './repositories/plannedWorkoutRepository'
import { refreshStoredFuelingPlans } from './nutrition/refresh-stored-fueling'
import { findStoredFuelingDays } from './nutrition/stored-fueling-days'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { createZoneProfileSnapshot } from '../../shared/structured-workout-contract'
import { PublishLockBusyError, withPlannedWorkoutPublishLock } from './planned-workout-publish-lock'
import { buildIntervalsSyncPayload, buildWorkoutDoc } from './planned-workout-sync-payload'
import {
  buildCanonicalPlannedWorkoutWriteData,
  sourceRating,
  scheduledStructure,
  writeCanonicalPlannedWorkoutStructure
} from './canonical-planned-workout-write'
import { resolveSportLoadTargeting } from './sport-load-targeting'
import {
  enteredLoadMark,
  enteredLoadOf,
  hasHandSetMark,
  isHandSetLoad,
  isZeroLoadHandSet,
  legacySessionLoad,
  markHandSetLoad
} from './template-load'
import { workoutValueError } from './workout-values'
import { loadStartTimePicker, pickStartTimeForDay } from './start-time-slots'
import { lockUser, USER_LOCK_TRANSACTION } from './user-lock'

export function normalizePlannedWorkoutDate(value: string | Date) {
  if (typeof value === 'string') {
    if (startsWithImpossibleDay(value)) {
      throw createError({ statusCode: 400, message: 'Invalid date' })
    }
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
    if (match) {
      const [, year, month, day] = match
      return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)))
    }
  }

  const rawDate = new Date(value)
  return new Date(Date.UTC(rawDate.getUTCFullYear(), rawDate.getUTCMonth(), rawDate.getUTCDate()))
}

/** One day, the same limit as for adjusting a workout and in the chat tools. */
const MAX_PLANNED_DURATION_SEC = 1440 * 60

type StoredPlannedValues = { durationSec?: number | null; tss?: number | null } | null

/**
 * Checks the duration, and the load, in the body of a request that creates or updates a planned
 * workout. Forms send every field back, so what is `stored` already passes.
 */
export function assertPlannedDuration(body: any, stored?: StoredPlannedValues) {
  const isValid = (value: unknown, max: number) =>
    value == null || (typeof value === 'number' && value >= 0 && value <= max)
  if (
    (!isValid(body?.durationSec, MAX_PLANNED_DURATION_SEC) &&
      body.durationSec !== stored?.durationSec) ||
    !isValid(body?.duration_minutes, MAX_PLANNED_DURATION_SEC / 60)
  ) {
    throw createError({
      statusCode: 400,
      message: 'The duration of a planned workout must be between 0 and 24 hours.'
    })
  }
  const loadError =
    body?.tss == null ? null : workoutValueError({ tss: Number(body.tss) }, { tss: stored?.tss })
  if (loadError) throw createError({ statusCode: 400, message: loadError })
}

/** The same check for a change of a stored planned workout. */
export async function assertPlannedChange(userId: string, workoutId: string, body: any) {
  // An empty change would still mark the workout as edited.
  if (!body) throw createError({ statusCode: 400, message: 'Invalid request body' })
  // An omitted date stays as it is; an emptied one would be taken for that while the time changes.
  if (body?.date === '' || body?.date === null) {
    throw createError({ statusCode: 400, message: 'A planned workout needs a date.' })
  }
  const hasValues = body?.durationSec != null || body?.tss != null
  const stored = hasValues
    ? await plannedWorkoutRepository.getById(workoutId, userId, {
        select: { durationSec: true, tss: true }
      })
    : null
  assertPlannedDuration(body, stored)
}

type IntervalsSyncResult = Awaited<ReturnType<typeof syncPlannedWorkoutToIntervals>>

/** Saves on a workout how its publication to Intervals.icu went. */
async function saveIntervalsSyncResult(
  userId: string,
  workoutId: string,
  syncResult: IntervalsSyncResult,
  data: Prisma.PlannedWorkoutUpdateInput = {}
) {
  return await plannedWorkoutRepository
    .update(workoutId, userId, {
      ...data,
      ...(!syncResult.isOutdated && {
        syncStatus: syncResult.synced ? 'SYNCED' : 'PENDING',
        lastSyncedAt: syncResult.synced ? (syncResult.publishedAt ?? new Date()) : undefined
      }),
      // An earlier publication may have marked the workout as clean after this edit was saved.
      ...(!syncResult.synced && { modifiedLocally: true }),
      syncError: syncResult.error || null,
      ...(syncResult.synced &&
        syncResult.result?.id && {
          externalId: String(syncResult.result.id)
        })
    })
    .catch(async (error: any) => {
      if (error?.code !== 'P2025') throw error
      // The workout was deleted while it was being published: take the event back.
      if (syncResult.synced && syncResult.result?.id) {
        await removeReplacedPlannedWorkoutsFromIntervals(userId, [
          { id: workoutId, externalId: String(syncResult.result.id) }
        ])
      }
      throw createError({ statusCode: 404, message: 'Workout not found' })
    })
}

async function getPlannedWorkoutSyncSettings(
  userId: string,
  client: Prisma.TransactionClient = prisma
) {
  const integration = await client.integration.findFirst({
    where: { userId, provider: 'intervals' }
  })
  const settings = (integration?.settings as any) || {}
  return {
    integration,
    importPlannedWorkouts: settings.importPlannedWorkouts !== false
  }
}

/** The checked structure fields of a new workout. Throws when its structure cannot be saved. */
async function buildNewStructureWrite(userId: string, body: any, isFromTemplate: boolean) {
  const structureSettings = body.structuredWorkout
    ? withIndoorFtp(
        await sportSettingsRepository.getForActivityType(userId, body.type || 'Ride'),
        body.type
      )
    : null
  const scheduled =
    body.structuredWorkout && scheduledStructure(body.structuredWorkout, structureSettings)
  const structureWrite = body.structuredWorkout
    ? buildCanonicalPlannedWorkoutWriteData({
        source: 'MANUAL_EDIT',
        sourceRating: sourceRating(body),
        structure: scheduled,
        zoneProfileSnapshot: createZoneProfileSnapshot(structureSettings),
        syncStatus: 'LOCAL_ONLY',
        ...resolveSportLoadTargeting(structureSettings),
        preservePlannedDuration: isFromTemplate
          ? scheduledDurationSec({
              saved: body.structuredWorkout,
              scheduled,
              durationSec: body.durationSec,
              sportSettings: structureSettings,
              workoutType: body.type || 'Ride'
            })
          : body.durationSec,
        workoutType: body.type || 'Ride',
        incrementRevision: false
      })
    : null
  if (structureWrite?.canonical?.diagnostics?.length) {
    throw createError({
      statusCode: 422,
      message: 'Structured workout has unresolved targets.',
      data: { diagnostics: structureWrite.canonical.diagnostics }
    })
  }
  if (body.structuredWorkout && !structureWrite?.canonical) {
    throw createError({ statusCode: 400, message: 'Invalid structured workout' })
  }
  return structureWrite
}

/** Whether a session scheduled from the library brings a load somebody chose. */
async function isHandSetLibraryLoad(userId: string, body: any) {
  if (typeof body.libraryTemplateId !== 'string' || !body.libraryTemplateId) return false
  const template = await prisma.workoutTemplate.findUnique({
    where: { id: body.libraryTemplateId },
    select: { userId: true }
  })
  return isHandSetLoad(
    body.tss,
    body.workIntensity,
    body.structuredWorkout,
    body.type || 'Ride',
    [userId, ...(template ? [template.userId] : [])],
    body.durationSec
  )
}

type NewPlannedWorkoutOptions = {
  /** A session of a plan template: a duration that came from the author's paces is not kept. */
  isFromTemplate?: boolean
  publish?: boolean
  keepTss?: boolean
  /** The load of the copied session, where an athlete gave it and there are no steps to mark. */
  enteredLoad?: number
}

/**
 * Checks a new workout and returns the row to create, without writing anything. `publish` tells
 * whether it goes to Intervals.icu once it is saved.
 */
export async function preparePlannedWorkoutForUser(
  userId: string,
  body: any,
  options: NewPlannedWorkoutOptions = {}
) {
  if (!body.date || !body.title) {
    throw createError({ statusCode: 400, message: 'Date and title are required' })
  }

  const trainingWeekId =
    typeof body.trainingWeekId === 'string' && body.trainingWeekId ? body.trainingWeekId : null
  if (trainingWeekId) {
    await plannedWorkoutRepository.assertTrainingWeekOwned(userId, trainingWeekId)
  }

  const forcedDate = normalizePlannedWorkoutDate(body.date)
  if (Number.isNaN(forcedDate.getTime())) {
    throw createError({ statusCode: 400, message: 'Invalid date' })
  }
  const defaultStartTime = body.startTime ? null : await getDefaultWorkoutStartTime(userId)
  const startTime = resolveNewWorkoutStartTime(body.startTime, body.type, defaultStartTime)
  const structureWrite = await buildNewStructureWrite(
    userId,
    body,
    Boolean(options.isFromTemplate || body.libraryTemplateId)
  )
  // A TSS the coach entered in a template stands over the structure's estimate. A calculated one
  // of a library session is calculated again with the athlete's thresholds.
  if (
    structureWrite &&
    ((options.keepTss && (body.tss > 0 || isZeroLoadHandSet(body.tss, body.structuredWorkout))) ||
      (await isHandSetLibraryLoad(userId, body)))
  ) {
    structureWrite.data.tss = body.tss
    // Only the mark tells that the load was chosen, when the steps are edited later.
    structureWrite.data.structuredWorkout = markHandSetLoad(
      structureWrite.data.structuredWorkout,
      true
    )
  }
  const distanceMeters = structureWrite?.data.distanceMeters ?? body.distanceMeters
  body = {
    ...body,
    ...(structureWrite ? structureWrite.data : {})
  }
  // Refuses a structure that cannot be published before anything is saved.
  await buildWorkoutDoc(userId, null, body)
  const { integration, importPlannedWorkouts } = await getPlannedWorkoutSyncSettings(userId)
  const publish = Boolean(integration) && importPlannedWorkouts && options.publish !== false

  const data = {
    userId,
    externalId: `adhoc-${randomUUID()}`,
    date: forcedDate,
    startTime,
    title: body.title,
    description: body.description || '',
    type: body.type || 'Ride',
    category: body.category,
    // A rest day or a note lasts no time. Anything else without a duration counts as an hour, also
    // with 0: that is what the calendars send for a session whose duration is not known.
    durationSec: body.durationSec || (hasNoDuration(body) ? 0 : 3600),
    tss: body.tss,
    workIntensity: body.workIntensity,
    fuelingStrategy: body.fuelingStrategy || 'STANDARD',
    completed: false,
    managedBy: 'USER',
    ...(trainingWeekId ? { trainingWeekId } : {}),
    ...(structureWrite ? structureWrite.data : {}),
    ...(isWithinWorkoutLimit('distanceMeters', distanceMeters) && { distanceMeters }),
    syncStatus: publish ? 'PENDING' : 'LOCAL_ONLY',
    rawJson: options.enteredLoad === undefined ? {} : enteredLoadMark(options.enteredLoad)
  } satisfies Prisma.PlannedWorkoutUncheckedCreateInput
  // Picked together with the creation, around what is on the calendar then. Only the default time
  // moves: without one the session stays open, and a race does not go around the training.
  const picksStartTime =
    !body.startTime &&
    startTime !== null &&
    !isPlannedNote(data) &&
    !RACE_CATEGORIES.includes(body.category ?? '')
  return { data, publish, picksStartTime, defaultStartTime }
}

/** The workout that an earlier, repeated request has saved under one of the ids. */
async function findRepeated(
  userId: string,
  ids: string[],
  client: Prisma.TransactionClient = prisma
): Promise<PlannedWorkout | null> {
  const saved = await client.plannedWorkout.findFirst({ where: { id: { in: ids } } })
  if (saved && saved.userId !== userId) {
    throw createError({ statusCode: 409, message: 'This ID is already in use.' })
  }
  return saved
}

/**
 * The first workout of a schedule has its id, and the others have ids that follow from it. So any
 * workout that is left tells that the schedule was saved, also after the first one was deleted.
 */
function scheduledWorkoutId(scheduleId: string, index: number) {
  if (index === 0) return scheduleId
  const hash = createHash('sha256').update(`${scheduleId}:${index}`).digest('hex')
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `5${hash.slice(13, 16)}`,
    `a${hash.slice(17, 20)}`,
    hash.slice(20, 32)
  ].join('-')
}

/** Queues the first publication of a saved workout, unless it is published or waits for that. */
async function queueMissingPublication(userId: string, workoutId: string) {
  return await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId)
    const workout = await tx.plannedWorkout.findFirst({ where: { id: workoutId, userId } })
    if (workout?.syncStatus !== 'PENDING' || isIntervalsEventId(workout.externalId)) return false
    const publication = {
      userId,
      entityType: 'planned_workout',
      entityId: workoutId,
      operation: 'CREATE'
    }
    const waiting = await tx.syncQueue.count({
      where: { ...publication, status: { in: ['PENDING', 'PROCESSING'] } }
    })
    if (waiting > 0) return false
    await tx.syncQueue.create({
      data: {
        ...publication,
        structureRevision: workout.structureRevision,
        payload: { id: workoutId, durationSec: workout.durationSec },
        status: 'PENDING',
        attempts: 0
      }
    })
    return true
  }, USER_LOCK_TRANSACTION)
}

/** What an interrupted request left undone for the workout it had saved. */
async function finishCreation(userId: string, workout: PlannedWorkout) {
  if (workout.syncStatus === 'PENDING' && !isIntervalsEventId(workout.externalId)) {
    const queue = () => queueMissingPublication(userId, workout.id)
    // The first request can still be publishing it. When that takes too long, the queue waits for
    // it and updates its event.
    const isQueued = await withPlannedWorkoutPublishLock(workout.id, queue).catch((error) => {
      if (!(error instanceof PublishLockBusyError)) throw error
      return queue()
    })
    if (isQueued) await processQueuedRemovals(1)
  }
  await refreshFueling(userId, [workout.date], 'Create')
}

/**
 * Puts prepared workouts on the calendar, in place of the open ones from the day `replaceFrom` on,
 * other than races.
 * Either all of it is saved or nothing. Intervals.icu gets the changes through the sync queue.
 * Notes are not in the returned counts, which are of workouts.
 * With `scheduleId` a repeated call changes nothing.
 */
export async function schedulePreparedPlannedWorkouts(
  userId: string,
  prepared: Array<Awaited<ReturnType<typeof preparePlannedWorkoutForUser>>>,
  { replaceFrom, scheduleId }: { replaceFrom?: Date; scheduleId?: string } = {}
) {
  const rows = prepared.map(({ data, publish, picksStartTime }, index) => ({
    publish,
    picksStartTime,
    data: { id: scheduleId ? scheduledWorkoutId(scheduleId, index) : randomUUID(), ...data }
  }))
  const createdCount = rows.filter((row) => !isPlannedNote(row.data)).length
  const published = rows.filter((row) => row.publish)

  const saved = await prisma.$transaction(
    async (tx) => {
      await lockUser(tx, userId)
      const ids = rows.map((row) => row.data.id)
      if (scheduleId && (await findRepeated(userId, ids, tx))) return null
      let deletedCount = 0
      let removedDates: Date[] = []
      let queued = published.length
      if (replaceFrom) {
        // A race is no session of a plan. Deleting it on Intervals.icu would also cost its goal.
        const { isNoRace } = await loadRaceFilters(tx, userId)
        const replaced = {
          userId,
          date: { gte: replaceFrom },
          ...NOT_COMPLETED,
          ...isNoRace
        } satisfies Prisma.PlannedWorkoutWhereInput
        const { importPlannedWorkouts } = await getPlannedWorkoutSyncSettings(userId, tx)
        const found = await tx.plannedWorkout.findMany({
          where: replaced,
          select: { date: true, type: true, category: true }
        })
        removedDates = found.map((workout) => workout.date)
        const removal = await deletePlannedWorkoutsAndQueueRemovals(tx, userId, replaced, {
          includeImported: importPlannedWorkouts,
          // Without synchronization their events stay, and must not come back once it is on.
          hideImported: !importPlannedWorkouts
        })
        deletedCount = Math.max(0, removal.deleted.count - found.filter(isPlannedNote).length)
        queued += removal.queued
      }

      const open = rows.filter((row) => row.picksStartTime)
      if (open.length > 0) {
        const days = open.map((row) => row.data.date.getTime())
        const pickStartTime = await loadStartTimePicker({
          userId,
          first: new Date(Math.min(...days)),
          last: new Date(Math.max(...days)),
          defaultStartTime: await getDefaultWorkoutStartTime(userId, tx),
          booked: rows.filter((row) => !row.picksStartTime).map((row) => row.data),
          client: tx
        })
        for (const { data } of open) {
          data.startTime = pickStartTime(data.date, data.type, data.durationSec)
        }
      }
      await tx.plannedWorkout.createMany({ data: rows.map((row) => row.data) })
      if (published.length > 0) {
        await tx.syncQueue.createMany({
          // The queue reads the workout again when it publishes it.
          data: published.map(({ data }) => ({
            userId,
            entityType: 'planned_workout',
            entityId: data.id,
            operation: 'CREATE',
            payload: { id: data.id, durationSec: data.durationSec },
            status: 'PENDING',
            attempts: 0
          }))
        })
      }
      return { deletedCount, removedDates, queued }
    },
    { maxWait: 10_000, timeout: 30_000 }
  )
  const createdDates = rows.map((row) => row.data.date)
  if (!saved) {
    // The first request may have stopped after saving. The queue is processed regularly anyway.
    const replacedDates = replaceFrom ? await findStoredFuelingDays(userId, replaceFrom) : []
    await refreshFueling(userId, [...replacedDates, ...createdDates], 'Apply')
    return { deletedCount: 0, createdCount }
  }
  const { deletedCount, removedDates, queued } = saved

  await processQueuedRemovals(queued)
  await publishActivityEvent(userId, {
    scope: 'calendar',
    entityType: 'bulk',
    reason: 'bulk_changed'
  })
  await refreshFueling(userId, [...removedDates, ...createdDates], 'Apply')

  return { deletedCount, createdCount }
}

/**
 * `body.creationId` becomes the id of the workout, so that a request repeated after a lost answer
 * finds the saved one (`repeated`) instead of adding another.
 */
export async function createPlannedWorkoutForUser(
  userId: string,
  body: any,
  options: NewPlannedWorkoutOptions = {}
) {
  const creationId = z.uuid().nullish().safeParse(body.creationId)
  if (!creationId.success) {
    throw createError({ statusCode: 400, message: 'Invalid creation ID.' })
  }
  const id = creationId.data
  const earlier = id ? await findRepeated(userId, [id]) : null
  if (earlier) {
    await finishCreation(userId, earlier)
    return { success: true, workout: earlier, repeated: true }
  }

  const { data, publish, picksStartTime, defaultStartTime } = await preparePlannedWorkoutForUser(
    userId,
    body,
    options
  )
  const pickStartTime = async (client: Prisma.TransactionClient) => {
    const { date, type, durationSec } = data
    return {
      startTime: await pickStartTimeForDay({
        userId,
        date,
        type,
        durationSec,
        defaultStartTime,
        client
      })
    }
  }
  let plannedWorkout: PlannedWorkout
  try {
    plannedWorkout = await plannedWorkoutRepository.create(
      id ? { ...data, id } : data,
      ...(picksStartTime ? [pickStartTime] : [])
    )
  } catch (error: any) {
    // The first request can save it in the meantime.
    const saved = id && error?.code === 'P2002' ? await findRepeated(userId, [id]) : null
    if (!saved) throw error
    await finishCreation(userId, saved)
    return { success: true, workout: saved, repeated: true }
  }

  if (publish) {
    // The workout is saved, so a failed publication must not fail the request.
    const syncResult = await syncPlannedWorkoutToIntervals('CREATE', plannedWorkout, userId).catch(
      (error): IntervalsSyncResult => {
        console.error('Failed to sync to Intervals.icu:', error)
        return { success: false, synced: false, error: error?.message }
      }
    )
    plannedWorkout = await saveIntervalsSyncResult(
      userId,
      plannedWorkout.id,
      syncResult,
      syncResult.synced ? { rawJson: syncResult.result } : {}
    )
  }

  await refreshFueling(userId, [data.date], 'Create')

  return {
    success: true,
    workout: plannedWorkout
  }
}

/** The targets of the given days and of the days that load carbohydrate for them. */
function refreshFueling(userId: string, dates: Date[], action: string) {
  return refreshStoredFuelingPlans(userId, dates, `PlannedWorkout${action}`, {
    includePast: true,
    createMissing: true
  })
}

/**
 * Marks a workout of a plan as the athlete's own, so that recalculating the week keeps it.
 * Without the tag only the publish target tells that its event is not an imported one.
 */
export async function takeOverPlannedWorkout(userId: string, workoutId: string) {
  const workout = await plannedWorkoutRepository.getById(workoutId, userId, {
    include: { publishTargets: PUBLISHED_EVENT_TARGETS }
  })
  if (!workout || workout.managedBy === 'USER') return

  await plannedWorkoutRepository.update(
    workoutId,
    userId,
    athleteTakeoverFields({ ...workout, id: workoutId })
  )
}

/** Whether date changes of published workouts are sent to Intervals.icu. */
export async function isPlannedWorkoutSyncEnabled(
  userId: string,
  client?: Prisma.TransactionClient
) {
  const { integration, importPlannedWorkouts } = await getPlannedWorkoutSyncSettings(userId, client)
  return Boolean(integration) && importPlannedWorkouts
}

/**
 * An imported race is both a workout on the calendar and an event. Changes the event along with its
 * workout, whose publication also tells Intervals.icu about the event. Returns the days that lost
 * sessions to a moved race.
 */
async function updateRaceOfWorkout(
  tx: Prisma.TransactionClient,
  userId: string,
  externalId: string,
  changes: Partial<Pick<Event, 'title' | 'description' | 'type' | 'startTime' | 'date'>>
): Promise<Date[]> {
  const race = await tx.event.findUnique({
    where: { userId_source_externalId: { userId, source: 'intervals', externalId } },
    select: { id: true, date: true, endDate: true, priority: true, subType: true }
  })
  if (!race) return []
  const { date, ...rest } = changes
  const isMoved = date && normalizePlannedWorkoutDate(race.date).getTime() !== date.getTime()
  const data = { ...rest, ...(isMoved && { date }) }
  if (Object.keys(data).length === 0) return []
  const updated = await keepGoalDeadlines(
    userId,
    { id: race.id },
    () => eventRepository.update(race.id, userId, data, { tx }),
    tx
  )
  // The periodic sync removes the published copies.
  return isMoved ? (await clearNewRaceDays(tx, userId, race, updated)).dates : []
}

/** The fields that a race on the calendar shares with its event. */
const RACE_FIELDS = ['title', 'description', 'type', 'startTime', 'date'] as const

/**
 * Changes the event of a race as far as an edit changes its workout. Call it with the workout
 * locked, so that overlapping edits reach both in the same order.
 */
async function updateRaceAlong(
  tx: Prisma.TransactionClient,
  userId: string,
  workoutId: string,
  changes: Record<string, any>
) {
  const { externalId, ...stored } = await tx.plannedWorkout.findUniqueOrThrow({
    where: { id: workoutId },
    select: {
      externalId: true,
      title: true,
      description: true,
      type: true,
      startTime: true,
      date: true
    }
  })
  const raceFields = Object.fromEntries(
    RACE_FIELDS.filter((key) => key in changes && String(changes[key]) !== String(stored[key])).map(
      (key) => [key, changes[key]]
    )
  )
  if (Object.keys(raceFields).length === 0) return []
  return updateRaceOfWorkout(tx, userId, externalId, raceFields)
}

/**
 * Changes the workout on the calendar along with its imported race. One with a recording stays as
 * it is. Returns the days whose workouts changed.
 */
export async function updateWorkoutOfRace(
  tx: Prisma.TransactionClient,
  userId: string,
  before: Event,
  after: Event
): Promise<Date[]> {
  if (after.source !== 'intervals' || !isIntervalsEventId(after.externalId)) return []
  const workout = await tx.plannedWorkout.findFirst({
    where: { userId, externalId: after.externalId, ...NOT_COMPLETED }
  })
  if (!workout) return []

  const date = normalizePlannedWorkoutDate(after.date)
  const isMoved = normalizePlannedWorkoutDate(before.date).getTime() !== date.getTime()
  const isChanged = (key: keyof Event) => before[key] !== after[key]
  // The steps belong to the sport and the duration; the next import brings both together.
  const hasStructure = hasRenderableStructure(workout.structuredWorkout)
  const data: Prisma.PlannedWorkoutUpdateInput = {
    ...(isMoved && {
      date,
      ...reopenIfSkipped(workout),
      ...(await trainingWeekAfterMove(tx, workout, date))
    }),
    ...(isChanged('title') && { title: after.title }),
    ...(isChanged('description') && {
      description: cleanIntervalsDescription(after.description || '')
    }),
    ...(isChanged('startTime') && { startTime: after.startTime || null }),
    ...(isChanged('priority') && {
      category: after.priority ? `RACE_${after.priority}` : 'WORKOUT'
    }),
    ...(!hasStructure && isChanged('type') && { type: after.type }),
    ...(!hasStructure &&
      isChanged('expectedDuration') &&
      after.expectedDuration && { durationSec: Math.round(after.expectedDuration * 3600) })
  }
  if (Object.keys(data).length === 0) return []
  await tx.plannedWorkout.update({ where: { id: workout.id }, data })
  return isMoved ? [workout.date, date] : [date]
}

/**
 * Marks workouts whose date changed in this transaction, so that an import does not remove or
 * move back the published ones before Intervals.icu has the new dates. Returns the ids to pass
 * to `queueMovedPlannedWorkouts` after the commit; none when sync is off. Adds the days that lost
 * sessions to a moved race to `clearedDates`.
 */
export async function markMovedPlannedWorkouts(
  tx: Prisma.TransactionClient,
  userId: string,
  moved: Prisma.PlannedWorkoutWhereInput,
  clearedDates: Date[] = []
): Promise<string[]> {
  const workouts = await tx.plannedWorkout.findMany({
    where: { ...moved, userId },
    select: {
      id: true,
      userId: true,
      externalId: true,
      date: true,
      managedBy: true,
      publishTargets: PUBLISHED_EVENT_TARGETS
    }
  })
  for (const workout of workouts) {
    const externalId = await findEventToAdopt(tx, workout)
    if (!externalId) continue
    await tx.plannedWorkout.update({ where: { id: workout.id }, data: { externalId } })
    workout.externalId = externalId
  }
  const published = workouts.filter((w) => isIntervalsEventId(w.externalId))
  const publishedIds = published.map((w) => w.id)
  if (publishedIds.length === 0) return []
  // A shifted plan moves many workouts, few of which are races.
  const races = await tx.event.findMany({
    where: { userId, source: 'intervals', externalId: { in: published.map((w) => w.externalId) } },
    select: { externalId: true }
  })
  for (const { externalId, date } of published) {
    if (!races.some((race) => race.externalId === externalId)) continue
    clearedDates.push(...(await updateRaceOfWorkout(tx, userId, externalId, { date })))
  }

  await tx.plannedWorkout.updateMany({
    where: { id: { in: publishedIds } },
    data: { syncStatus: 'PENDING', modifiedLocally: true }
  })
  return (await isPlannedWorkoutSyncEnabled(userId, tx)) ? publishedIds : []
}

/**
 * Queues the Intervals.icu updates of published workouts whose dates were changed together.
 * Call it after the change is committed; it never throws.
 */
export async function queueMovedPlannedWorkouts(userId: string, workoutIds: string[]) {
  if (workoutIds.length === 0) return

  try {
    const workouts = await prisma.plannedWorkout.findMany({
      where: { id: { in: workoutIds }, userId }
    })
    // The new updates carry the whole workout, so an older one must not be replayed after them. One
    // of a revision saved since the workouts were read stays: the queue skips ours in its favour.
    await prisma.syncQueue.updateMany({
      where: {
        userId,
        entityType: 'planned_workout',
        entityId: { in: workoutIds },
        operation: 'UPDATE',
        status: 'PENDING',
        OR: [
          { structureRevision: null },
          ...workouts.map(({ id, structureRevision }) => ({
            entityId: id,
            structureRevision: { lte: structureRevision }
          }))
        ]
      },
      data: { status: 'SUPERSEDED', completedAt: new Date(), error: null }
    })

    for (const workout of workouts) {
      try {
        await queueSyncOperation({
          userId,
          entityType: 'planned_workout',
          entityId: workout.id,
          operation: 'UPDATE',
          structureRevision: workout.structureRevision,
          payload: await buildIntervalsSyncPayload(userId, workout)
        })
      } catch (error) {
        console.error(`Failed to queue the moved workout ${workout.id}:`, error)
        await prisma.plannedWorkout.update({
          where: { id: workout.id },
          data: {
            syncStatus: 'FAILED',
            syncError: 'The new date could not be sent to Intervals.icu.'
          }
        })
      }
    }

    // The periodic sync also processes the queue, so a failed dispatch only delays the updates.
    await dispatchTask('process-sync-queue', {})
  } catch (error) {
    console.error('Failed to queue moved workouts for Intervals.icu:', error)
  }
}

/**
 * Makes the sessions among these that the athlete is having adjusted their own, without the plan:
 * they stay like one that the athlete edited. Those of a template are on no calendar.
 */
async function keepAdjustedSessions(
  tx: Prisma.TransactionClient,
  where: Prisma.PlannedWorkoutWhereInput
) {
  const candidates = await tx.plannedWorkout.findMany({
    where: {
      ...where,
      managedBy: { not: 'USER' },
      trainingWeek: { block: { plan: { isTemplate: false } } },
      structureGenerationRuns: { some: RUNNING_ADJUSTMENTS.where }
    },
    select: {
      id: true,
      externalId: true,
      managedBy: true,
      publishTargets: PUBLISHED_EVENT_TARGETS,
      structureGenerationRuns: RUNNING_ADJUSTMENTS
    }
  })
  for (const workout of candidates.filter(isBeingAdjusted)) {
    await tx.plannedWorkout.update({
      where: { id: workout.id },
      data: { trainingWeek: { disconnect: true }, ...athleteTakeoverFields(workout) }
    })
  }
}

/**
 * Deletes the generated workouts of weeks that are about to be deleted, and queues the removal of
 * their Intervals.icu events. Completed ones, races on the calendar and those of the athlete stay:
 * deleting the weeks only detaches them. One that the athlete is having adjusted becomes theirs.
 * Returns the number of queued removals, to pass to `processQueuedRemovals` after the commit. With
 * `from`, only workouts on or after that day are deleted, and with `only`, only those that also
 * match it.
 */
export async function removeGeneratedPlannedWorkouts(
  tx: Prisma.TransactionClient,
  userId: string,
  weekIds: string[],
  from?: Date,
  only?: Prisma.PlannedWorkoutWhereInput
): Promise<number> {
  if (weekIds.length === 0) return 0

  const { isNoRace } = await loadRaceFilters(tx, userId)
  // The race of a template is on no calendar. Without its week it would appear there, in 1970.
  const isOfTemplate = { trainingWeek: { block: { plan: { isTemplate: true } } } }
  const where = {
    userId,
    trainingWeekId: { in: weekIds },
    managedBy: { not: 'USER' },
    ...(from ? { date: { gte: from } } : {}),
    ...NOT_COMPLETED,
    AND: [{ OR: [isNoRace, isOfTemplate] }, ...(only ? [only] : [])]
  } satisfies Prisma.PlannedWorkoutWhereInput
  await keepAdjustedSessions(tx, where)
  return (await deletePlannedWorkoutsAndQueueRemovals(tx, userId, where)).queued
}

/**
 * Weeks generated by older releases do not name their plan. Such a week belongs to the plan when a
 * week of the plan covers its days and holds generated workouts there. It stays when generated
 * workouts without any plan are on those days, because then it can be about them.
 */
async function endLegacyWeeks(
  tx: Prisma.TransactionClient,
  userId: string,
  planId: string,
  from: Date,
  to?: Date
) {
  const activeWeeks = await tx.weeklyTrainingPlan.findMany({
    where: {
      userId,
      status: 'ACTIVE',
      weekEndDate: { gte: from },
      ...(to && { weekStartDate: { lte: to } })
    },
    select: { id: true, weekStartDate: true, weekEndDate: true, planJson: true }
  })
  const endedIds: string[] = []
  for (const { id, weekStartDate, weekEndDate, planJson } of activeWeeks) {
    // Null stands for a week that was generated without a plan.
    if ((planJson as { trainingPlanId?: string | null } | null)?.trainingPlanId !== undefined) {
      continue
    }
    const generated = {
      userId,
      managedBy: { not: 'USER' },
      date: { gte: weekStartDate, lte: weekEndDate }
    } satisfies Prisma.PlannedWorkoutWhereInput
    const ofPlan = await tx.plannedWorkout.findFirst({
      where: {
        ...generated,
        trainingWeek: {
          block: { trainingPlanId: planId },
          // Weeks saved before CW-1244 can start on the day before.
          startDate: { lte: new Date(weekStartDate.getTime() + 24 * 60 * 60 * 1000) },
          endDate: { gte: weekEndDate }
        }
      },
      select: { id: true }
    })
    if (!ofPlan) continue
    const withoutPlan = await tx.plannedWorkout.findFirst({
      where: { ...generated, trainingWeekId: null, externalId: { startsWith: 'ai_gen_' } },
      select: { id: true }
    })
    if (!withoutPlan) endedIds.push(id)
  }
  if (endedIds.length === 0) return
  await tx.weeklyTrainingPlan.updateMany({
    where: { id: { in: endedIds } },
    data: { status: ENDED_WEEK_STATUS }
  })
}

/**
 * The weeks generated for a plan that touch these days no longer count as current. Call it before
 * the sessions of the plan on these days change: they tell which plan an older week belongs to.
 */
export async function endGeneratedWeeks(
  tx: Prisma.TransactionClient,
  userId: string,
  planId: string,
  from: Date,
  to?: Date
) {
  await tx.weeklyTrainingPlan.updateMany({
    where: {
      userId,
      status: 'ACTIVE',
      weekEndDate: { gte: from },
      ...(to && { weekStartDate: { lte: to } }),
      planJson: { path: ['trainingPlanId'], equals: planId }
    },
    data: { status: ENDED_WEEK_STATUS }
  })
  await endLegacyWeeks(tx, userId, planId, from, to)
}

/**
 * Clears a plan that is no longer active from the calendar, from the given day on, up to and
 * including `to` when it is given. The athlete's own workouts and races stay without the plan, and
 * completed ones stay as they are. The weeks generated for the plan that end on that day or later no
 * longer count as current. Run `processQueuedRemovals` after the transaction.
 */
export async function clearFuturePlanWorkouts(
  tx: Prisma.TransactionClient,
  userId: string,
  planId: string,
  from: Date,
  to?: Date
) {
  const weeks = await tx.trainingWeek.findMany({
    where: { block: { trainingPlanId: planId } },
    select: { id: true }
  })
  const weekIds = weeks.map((week) => week.id)
  const future = {
    userId,
    trainingWeekId: { in: weekIds },
    date: { gte: from, ...(to && { lte: to }) }
  }
  const { isRace, isNoRace } = await loadRaceFilters(tx, userId)

  await tx.plannedWorkout.updateMany({
    where: { ...future, completed: false, managedBy: 'USER' },
    data: { trainingWeekId: null }
  })
  await tx.plannedWorkout.updateMany({
    where: { ...future, ...NOT_COMPLETED, AND: [isRace] },
    data: { trainingWeekId: null }
  })
  await endGeneratedWeeks(tx, userId, planId, from, to)
  const open = { ...future, managedBy: { not: 'USER' }, ...NOT_COMPLETED, AND: [isNoRace] }
  await keepAdjustedSessions(tx, open)
  const deletedWorkouts = await tx.plannedWorkout.count({ where: open })
  const queuedRemovals = await removeGeneratedPlannedWorkouts(
    tx,
    userId,
    weekIds,
    from,
    to && { date: { lte: to } }
  )
  return { deletedWorkouts, queuedRemovals }
}

/** Starts the changes that a transaction queued for Intervals.icu; it never throws. */
export async function processQueuedRemovals(queued: number) {
  if (queued === 0) return
  try {
    await dispatchTask('process-sync-queue', {})
  } catch (error) {
    // The periodic sync also processes the queue, so this only delays the changes.
    console.error('Failed to start the queued Intervals.icu changes:', error)
  }
}

/** Types can be free text, so a change counts only when both name a sport. */
export function isOtherSport(from: string | null | undefined, to: string) {
  const oldSport = namedWorkoutSport(from)
  if (!oldSport) return false
  if (/^(rest|note)\b/i.test(to)) return true
  const newSport = namedWorkoutSport(to)
  return newSport !== null && newSport !== oldSport
}

/** The load of a strength session follows its length, unless somebody chose it. */
function strengthLoadAfterEdit(existing: any, durationSec: number) {
  const structure = existing.structuredWorkout
  if (!isStrengthRoutine(structure)) return {}
  const rate = (sessionDurationSec?: number | null) =>
    computeStructuredWorkoutMetrics(structure, {
      refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 },
      fallbackOrder: [],
      sessionDurationSec
    })
  const rating = structure.loadRating
  // Before ratings, the load could also come from the sets alone.
  const isCalculated =
    !structure.isLoadHandSet &&
    (typeof rating?.tss === 'number'
      ? rating.tss === existing.tss
      : [rate(existing.durationSec), rate()].some(({ tss }) => tss === existing.tss))
  const { tss, workIntensity } = rate(durationSec)
  return {
    ...(isCalculated && { tss, workIntensity }),
    ...(rating && { structuredWorkout: { ...structure, loadRating: { ...rating, tss } } })
  }
}

/**
 * What an edit of the sport or the duration does to the steps of a session. Steps of another sport
 * go; for another duration they are stretched. Either way a generation that still runs worked from
 * the old values: `supersedesGeneration` stops it together with the edit, and `restart` starts it
 * again once the edit is saved.
 */
async function structureFieldsAfterEdit(
  userId: string,
  existing: any,
  edit: { type?: string; durationSec?: number }
) {
  const sportChanged = Boolean(edit.type && isOtherSport(existing.type, edit.type))
  const durationChanged = Boolean(edit.durationSec && edit.durationSec !== existing.durationSec)
  if (!sportChanged && !durationChanged) return { fields: {}, supersedesGeneration: false }

  const run = await findActiveStructureGenerationRun(existing.id)
  const superseded = { generationRevision: { increment: 1 } }
  const hasStructure = hasRenderableStructure(existing.structuredWorkout)
  // An adjustment changes steps that are there, so without them only a new generation helps.
  const restart =
    run && (run.mode === 'generate' || sportChanged || !hasStructure)
      ? { run, keepOverrides: !sportChanged }
      : undefined
  if (sportChanged) {
    return {
      fields: hasStructure ? buildStructureClearFields() : superseded,
      supersedesGeneration: true,
      restart
    }
  }

  const previous = existing.structuredWorkout
  const stepsOnly = hasOnlySteps(previous)
  const legacy =
    stepsOnly && existing.tss > 0 && !previous.loadRating && !previous.isLoadHandSet
      ? await legacySessionLoad(existing, userId)
      : undefined
  const scaled = scaleStructureToDuration(
    existing.structuredWorkout,
    existing.durationSec,
    edit.durationSec!,
    edit.type || existing.type
  )
  // Load and distance belong to the planned duration, which the steps need not have added up to.
  const oldDurationSec =
    existing.durationSec || getStructuredWorkoutStepDurationSec(existing.structuredWorkout)
  const factor = oldDurationSec ? edit.durationSec! / oldDurationSec : 1
  const stretch = (value: number | null | undefined) => value && Math.round(value * factor)
  // The calculated load follows along, or the stretched one would count as entered by hand.
  const structure: any = scaled ?? existing.structuredWorkout
  const rating = stepsOnly && (structure?.loadRating ?? legacy?.loadRating)
  const rated = rating
    ? { ...structure, loadRating: { ...rating, tss: stretch(rating.tss) } }
    : legacy?.isLoadHandSet
      ? markHandSetLoad(structure, true)
      : structure
  return {
    fields: {
      ...superseded,
      ...(scaled
        ? {
            ...buildStructureEditFields(rated, 'USER'),
            structureRevision: { increment: 1 }
          }
        : rating && { structuredWorkout: rated }),
      ...(stepsOnly && {
        distanceMeters: stretch(existing.distanceMeters),
        tss: stretch(existing.tss)
      }),
      ...strengthLoadAfterEdit(existing, edit.durationSec!)
    },
    supersedesGeneration: true,
    restart
  }
}

/**
 * Throws when the workout is no longer scheduled as `sourceDate` and `sourceStartTime` say, the
 * schedule that the athlete saw. Callers that send neither are not checked.
 */
function assertScheduleSeen(
  body: { sourceDate?: string; sourceStartTime?: string | null },
  current: { date: Date; startTime?: string | null }
) {
  const isMoved =
    body.sourceDate &&
    normalizePlannedWorkoutDate(body.sourceDate).getTime() !== current.date.getTime()
  const hasOtherTime =
    body.sourceStartTime !== undefined &&
    normalizeStartTime(body.sourceStartTime || '') !== normalizeStartTime(current.startTime || '')
  if (isMoved || hasOtherTime) {
    throw createError({
      statusCode: 409,
      message: 'This workout was rescheduled in the meantime. Check its new time and try again.'
    })
  }
}

/** Throws when the stored workout is no longer the one that a change was made for. */
type AssertCurrent = (current: CurrentSession) => void

/** The activity of a done workout stays on its day, and the plan with it. */
function assertMovable(workout: Parameters<typeof isCompletedPlannedWorkout>[0]) {
  if (isCompletedPlannedWorkout(workout)) {
    throw createError({
      statusCode: 409,
      message: 'A completed workout cannot be moved to another day.'
    })
  }
}

/**
 * Updates a planned workout and its Intervals.icu event. With `publishLocal: false`, a workout
 * that was never published stays in Coach Watts only. With `restartGeneration: false`, the caller
 * itself starts a generation after the update. With `sourceDate` or `sourceStartTime` in the body,
 * a workout that was rescheduled since is refused. So is another day for a completed one.
 * With `expectedDescription`, throws P2025 and saves nothing when the description is another now.
 * With `isLoadEntered: false`, a new load is not one that somebody chose. What `onSaved` writes is
 * saved together with the update.
 */
export async function updatePlannedWorkoutForUser(
  userId: string,
  workoutId: string,
  body: any,
  options: PlannedWorkoutUpdateOptions = {}
) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await updateStoredPlannedWorkout(userId, workoutId, body, options)
    } catch (error) {
      if (!(error instanceof StepsChangedError)) throw error
      if (attempt === UPDATE_ATTEMPTS) {
        throw createError({
          statusCode: 409,
          message: 'This workout was changed after you opened it. Reload it before you save.'
        })
      }
    }
  }
}

type PlannedWorkoutUpdateOptions = {
  publishLocal?: boolean
  restartGeneration?: boolean
  returnPendingOnSyncError?: boolean
  assertCurrent?: AssertCurrent
  expectedDescription?: string | null
  isLoadEntered?: boolean
  onSaved?: (saved: PlannedWorkout, tx: Prisma.TransactionClient) => Promise<void>
}

const UPDATE_ATTEMPTS = 3

/** The update was made from steps that are no longer the stored ones. Nothing was saved. */
class StepsChangedError extends Error {}

/** Whether an update gives the session other content than it has. */
function changesContent(existing: PlannedWorkout, body: any) {
  const isOtherText = (sent: unknown, stored: unknown) =>
    sent !== undefined && String(sent ?? '').trim() !== String(stored ?? '').trim()
  const isOtherValue = (sent: unknown, stored: unknown) =>
    sent !== undefined && sent !== (stored ?? null)
  const durationSec = body.duration_minutes ? body.duration_minutes * 60 : body.durationSec
  return (
    (Boolean(body.title) && isOtherText(body.title, existing.title)) ||
    isOtherText(body.description, existing.description) ||
    (Boolean(body.type) && body.type !== existing.type) ||
    (durationSec !== undefined && (durationSec ?? 0) !== (existing.durationSec ?? 0)) ||
    isOtherValue(body.tss, existing.tss) ||
    isOtherValue(body.workIntensity, existing.workIntensity) ||
    isOtherValue(body.fuelingStrategy, existing.fuelingStrategy) ||
    body.structuredWorkout !== undefined
  )
}

/** The structure after an athlete entered a load for the session, or emptied it. */
function structureWithEnteredLoad(structure: unknown, tss: number | null) {
  if (!hasRenderableStructure(structure)) return undefined
  if (tss === null) return hasHandSetMark(structure) ? markHandSetLoad(structure, false) : undefined
  // A form also sends the load that was calculated for a new duration.
  const isCalculated = tss > 0 && (structure as any).loadRating?.tss === tss
  return isCalculated ? undefined : markHandSetLoad(structure, true)
}

async function updateStoredPlannedWorkout(
  userId: string,
  workoutId: string,
  body: any,
  options: PlannedWorkoutUpdateOptions
) {
  const existing = (await plannedWorkoutRepository.getById(workoutId, userId, {
    include: {
      publishTargets: PUBLISHED_EVENT_TARGETS,
      completedWorkouts: { where: { isDuplicate: false }, select: { id: true }, take: 1 }
    }
  })) as (PlannedWorkout & Pick<CurrentSession, 'completedWorkouts'>) | null
  if (!existing) {
    throw createError({ statusCode: 404, message: 'Workout not found' })
  }

  // Before anything is saved, and again together with the update.
  const checksSchedule = Boolean(body.sourceDate) || body.sourceStartTime !== undefined
  if (checksSchedule) assertScheduleSeen(body, existing)
  options.assertCurrent?.(existing)

  const forcedDate = body.date ? normalizePlannedWorkoutDate(body.date) : undefined
  const adoptedEventId = await findEventToAdopt(
    prisma,
    existing as Parameters<typeof findEventToAdopt>[1]
  )
  const isLocal =
    !adoptedEventId &&
    (existing.syncStatus === 'LOCAL_ONLY' || !isIntervalsEventId(existing.externalId))
  const syncSettings = await getPlannedWorkoutSyncSettings(userId)
  const importPlannedWorkouts =
    syncSettings.importPlannedWorkouts &&
    (isLocal
      ? options.publishLocal !== false && Boolean(syncSettings.integration)
      : options.publishLocal !== false || Boolean(syncSettings.integration))
  const structureSettings =
    body.structuredWorkout !== undefined
      ? withIndoorFtp(
          await sportSettingsRepository.getForActivityType(
            userId,
            body.type || existing.type || 'Ride'
          ),
          body.type || existing.type
        )
      : null
  const { refs, fallbackOrder } = resolveSportLoadTargeting(structureSettings)

  // Content edits re-tag AI-managed sessions as athlete-owned so RECALCULATE_WEEK / plan cleanup
  // preserve them instead of silently deleting. Forms also send stored values back, and another
  // day or time is only a move.
  const isContentEdit = changesContent(existing, body)

  // A moved workout changes the targets of the day it left as well as the day it landed on.
  const leftDate =
    forcedDate && existing.date && new Date(existing.date).getTime() !== forcedDate.getTime()

  const structureEdit: Awaited<ReturnType<typeof structureFieldsAfterEdit>> =
    body.structuredWorkout === undefined
      ? await structureFieldsAfterEdit(userId, existing, {
          type: body.type,
          durationSec: body.duration_minutes ? body.duration_minutes * 60 : body.durationSec
        })
      : { fields: {}, supersedesGeneration: false }

  // The duration of a rest day or a note can go; for a session 0 means that it is not known.
  const clearsDuration =
    (body.duration_minutes ?? body.durationSec) === 0 &&
    hasNoDuration({ type: body.type || existing.type, category: existing.category })
  // A rest day that becomes a session counts as an hour until its duration is known, like a new one.
  const assumesDuration =
    !existing.durationSec &&
    hasNoDuration(existing) &&
    !hasNoDuration({ type: body.type || existing.type, category: existing.category })

  // Also when it is an empty one already: a repeated request still sends the values of the session.
  const becomesRest =
    body.type === 'Rest' &&
    !body.structuredWorkout &&
    (existing.type !== 'Rest' ||
      (!existing.durationSec &&
        !existing.tss &&
        !hasRenderableStructure(existing.structuredWorkout)))
  // Steps that stay or change bring their own values.
  const losesSportValues =
    Boolean(body.type) &&
    !body.structuredWorkout &&
    !hasRenderableStructure(existing.structuredWorkout) &&
    isMovedToOtherSport(existing.type, body.type)
  const changesSport = Boolean(body.type) && isOtherSport(existing.type, body.type)
  // A form also sends the stored intensity back.
  const setsIntensity =
    body.workIntensity !== undefined &&
    !((losesSportValues || changesSport) && body.workIntensity === existing.workIntensity)

  const changes: Prisma.PlannedWorkoutUpdateInput = {
    ...(losesSportValues && { distanceMeters: null, workIntensity: null }),
    ...((losesSportValues || changesSport) && NO_GENERATION_SETTINGS),
    ...structureEdit.fields,
    ...(adoptedEventId && { externalId: adoptedEventId }),
    ...(forcedDate && { date: forcedDate }),
    ...(leftDate && reopenIfSkipped(existing)),
    ...(leftDate && (await trainingWeekAfterMove(prisma, existing, forcedDate!))),
    ...(body.title && { title: body.title }),
    ...(body.description !== undefined && { description: body.description }),
    ...(body.type && { type: body.type }),
    ...(body.startTime !== undefined && {
      startTime: body.startTime ? normalizeStartTime(body.startTime) : null
    }),
    ...(assumesDuration && !body.structuredWorkout && { durationSec: 3600 }),
    // The 0 was the load of the rest day. That of the session is not known.
    ...(assumesDuration && !body.structuredWorkout && existing.tss === 0 && { tss: null }),
    ...(body.durationSec && !body.structuredWorkout && { durationSec: body.durationSec }),
    ...(body.duration_minutes &&
      !body.structuredWorkout && { durationSec: body.duration_minutes * 60 }),
    ...(clearsDuration && !body.structuredWorkout && { durationSec: 0 }),
    ...(body.tss !== undefined && !body.structuredWorkout && { tss: body.tss }),
    ...(setsIntensity && !body.structuredWorkout && { workIntensity: body.workIntensity }),
    ...(becomesRest && { durationSec: 0, tss: 0, distanceMeters: null, workIntensity: null }),
    ...(body.fuelingStrategy !== undefined && { fuelingStrategy: body.fuelingStrategy }),
    modifiedLocally: true,
    ...(isContentEdit ? athleteTakeoverFields({ ...existing, id: workoutId }) : {}),
    // Also without synchronization: Intervals.icu does not have this version of its event.
    ...((importPlannedWorkouts || !isLocal) && !body.structuredWorkout && { syncStatus: 'PENDING' })
  }
  const setsLoad =
    body.tss !== undefined && body.tss !== existing.tss && options.isLoadEntered !== false
  if (setsLoad && body.structuredWorkout === undefined) {
    const structure = changes.structuredWorkout ?? existing.structuredWorkout
    const marked = structureWithEnteredLoad(structure, body.tss)
    if (marked) changes.structuredWorkout = marked
    // Without steps only `rawJson` can tell the first ones that this load was chosen
    const isMarked = enteredLoadOf(existing.rawJson) !== undefined
    if (typeof body.tss === 'number' && (isMarked || !hasRenderableStructure(structure))) {
      changes.rawJson = { ...(existing.rawJson as object), ...enteredLoadMark(body.tss) }
    } else if (body.tss === null && isMarked) {
      const { coachWattsEnteredLoad: _cleared, ...raw } = existing.rawJson as Record<string, any>
      changes.rawJson = raw
    }
  }
  // Also when there were no steps to change: a generation can have saved some meanwhile.
  const dependsOnSteps =
    changes.structuredWorkout !== undefined || structureEdit.supersedesGeneration
  // Before the update of the other fields. With something to check, in the same transaction, so
  // that a refused edit changes nothing.
  const saveSteps = async (tx?: Prisma.TransactionClient) => {
    if (structureEdit.supersedesGeneration) {
      await supersedeActiveStructureGenerationRuns(workoutId, tx)
    }
    if (body.structuredWorkout === undefined) return
    const write = {
      source: 'MANUAL_EDIT' as const,
      structure: body.structuredWorkout,
      zoneProfileSnapshot:
        (!changesSport && (existing.structuredWorkout as any)?.zoneProfileSnapshot) ||
        createZoneProfileSnapshot(structureSettings),
      syncStatus: importPlannedWorkouts ? 'PENDING' : existing.syncStatus,
      refs,
      fallbackOrder,
      workoutType: body.type || existing.type,
      preservePlannedDuration: resolvePreservedPlannedDurationSec({
        canonical: body.structuredWorkout || {},
        existingDurationSec: existing.durationSec,
        providedDurationSec: body.duration_minutes ? body.duration_minutes * 60 : body.durationSec,
        refs,
        fallbackOrder,
        workoutType: body.type || existing.type
      })
    }
    // A form also sends the load that was calculated for the new steps.
    const isChosen =
      setsLoad &&
      typeof body.tss === 'number' &&
      body.tss !== buildCanonicalPlannedWorkoutWriteData(write).metrics.tss
    const replacesLoad = setsLoad && (typeof body.tss === 'number' || body.tss === null)
    await writeCanonicalPlannedWorkoutStructure({
      ...write,
      tx,
      plannedWorkoutId: workoutId,
      ...(isChosen
        ? { extra: { tss: body.tss } }
        : replacesLoad && { handSetLoad: 'recalculate' as const })
    })
  }
  // The event of an imported race changes together with its workout.
  const changesRace =
    isIntervalsEventId(existing.externalId) && RACE_FIELDS.some((key) => key in changes)
  const inTransaction =
    checksSchedule ||
    leftDate ||
    changesRace ||
    options.assertCurrent ||
    options.onSaved ||
    dependsOnSteps
  const expected =
    options.expectedDescription === undefined
      ? undefined
      : { description: options.expectedDescription }
  if (!inTransaction) await saveSteps()
  let clearedDates: Date[] = []
  const updated: any = inTransaction
    ? await plannedWorkoutRepository.update(
        workoutId,
        userId,
        changes,
        async (current, tx) => {
          assertScheduleSeen(body, current)
          options.assertCurrent?.(current)
          if (
            dependsOnSteps &&
            (current.structureRevision !== existing.structureRevision ||
              current.structureHash !== existing.structureHash)
          ) {
            throw new StepsChangedError()
          }
          if (leftDate) {
            assertMovable(
              await tx.plannedWorkout.findUniqueOrThrow({
                where: { id: workoutId },
                select: COMPLETION_FIELDS
              })
            )
          }
          await saveSteps(tx)
          if (changesRace) clearedDates = await updateRaceAlong(tx, userId, workoutId, changes)
        },
        ...(expected || options.onSaved ? [expected] : []),
        ...(options.onSaved ? [options.onSaved] : [])
      )
    : expected
      ? await plannedWorkoutRepository.update(workoutId, userId, changes, undefined, expected)
      : await plannedWorkoutRepository.update(workoutId, userId, changes)
  await discardAdherenceIfReplanned(existing, workoutId, changes)
  // An edit that publishes the workout itself needs no older request.
  if (leftDate && !importPlannedWorkouts && isHeldBySkip(existing)) {
    await resumeHeldPublications(userId, [workoutId])
  }

  try {
    const newDate = forcedDate || updated.date
    await refreshFueling(
      userId,
      [newDate, ...(leftDate ? [existing.date] : []), ...clearedDates],
      'Update'
    )

    if (importPlannedWorkouts) {
      let syncResult
      try {
        syncResult = await syncPlannedWorkoutToIntervals(
          isLocal ? 'CREATE' : 'UPDATE',
          await buildIntervalsSyncPayload(userId, updated, body),
          userId
        )
      } catch (error) {
        if (!options.returnPendingOnSyncError) throw error
        return {
          success: true,
          workout: updated,
          syncStatus: 'pending' as const,
          message: 'Workout saved. Intervals.icu sync is pending.'
        }
      }
      const finalWorkout = await saveIntervalsSyncResult(userId, workoutId, syncResult)

      return {
        success: true,
        workout: finalWorkout,
        // Without a connection there is nothing to wait for.
        syncStatus: syncResult.synced ? 'synced' : syncSettings.integration ? 'pending' : 'local',
        message: syncResult.message || 'Workout updated successfully'
      }
    }

    return {
      success: true,
      workout: updated,
      syncStatus: 'local',
      message: 'Workout updated locally (sync disabled)'
    }
  } finally {
    // Last, so that the new steps are not published before, or replaced by, this edit. The run it
    // superseded is gone, so also when the edit could not be published.
    if (structureEdit.restart && options.restartGeneration !== false && !hasNoDuration(updated)) {
      await restartStructureGeneration({
        userId,
        plannedWorkoutId: workoutId,
        structureRevision: updated.structureRevision,
        ...structureEdit.restart
      })
    }
  }
}

type DeletableWorkout = PlannedWorkout & Parameters<typeof getPublishedEventId>[0]

/** What a deletion does with the Intervals.icu event of a workout. */
async function planEventRemoval(
  client: Prisma.TransactionClient,
  userId: string,
  workout: DeletableWorkout,
  includeImported: boolean
) {
  const eventId = getPublishedEventId(workout) ?? (includeImported ? workout.externalId : null)
  // An imported event that stays there must not come back with the next import. One of a race does:
  // the race is still planned here.
  const isKeptEvent = !eventId && isIntervalsEventId(workout.externalId)
  const isOfRace =
    isKeptEvent &&
    (await client.event.count({
      where: { userId, source: 'intervals', externalId: workout.externalId }
    })) > 0
  return { eventId, isKeptEvent, isOfRace }
}

/**
 * Deletes a workout only as long as it is the one that was to be deleted. The removal of its event
 * is queued together with the delete and tried right after it, so that a refusal leaves both.
 */
async function deleteCheckedWorkout(
  userId: string,
  workoutId: string,
  includeImported: boolean,
  assertCurrent: AssertCurrent
) {
  const done: Partial<Awaited<ReturnType<typeof planEventRemoval>>> & { queued?: SyncQueue } = {}
  const integration = await prisma.integration.findFirst({
    where: { userId, provider: 'intervals' },
    select: { id: true }
  })
  await plannedWorkoutRepository.delete(workoutId, userId, async (current, tx) => {
    assertCurrent(current)
    // Again, because a publication can have given it an event meanwhile.
    const workout = await tx.plannedWorkout.findUniqueOrThrow({
      where: { id: workoutId },
      include: { publishTargets: PUBLISHED_EVENT_TARGETS }
    })
    const { eventId, isKeptEvent, isOfRace } = Object.assign(
      done,
      await planEventRemoval(tx, userId, workout, includeImported)
    )
    if (isKeptEvent && !isOfRace) {
      await tx.syncQueue.create({ data: hiddenWorkout(userId, workout) })
    } else if (isIntervalsEventId(eventId)) {
      done.queued = await tx.syncQueue.create({
        data: {
          userId,
          entityType: 'planned_workout',
          entityId: workoutId,
          operation: 'DELETE',
          payload: {
            id: workoutId,
            externalId: eventId,
            ...(!integration && eventAccount(workout.rawJson))
          },
          status: 'PENDING',
          ...(!integration && { error: NO_INTEGRATION_ERROR }),
          attempts: 0
        }
      })
    }
  })
  // The workout is gone by now, so a failure here only delays the removal.
  const { queued, ...removal } = done
  const isRemoved =
    !queued || !integration || (await processSyncQueueItem(queued).catch(() => false))
  return { ...removal, removalPending: !isRemoved }
}

export async function deletePlannedWorkoutForUser(
  userId: string,
  workoutId: string,
  {
    publishedOnly = false,
    assertCurrent
  }: {
    publishedOnly?: boolean
    /** Throws when the stored workout is not the one that was to be deleted. */
    assertCurrent?: AssertCurrent
  } = {}
) {
  const workout = await plannedWorkoutRepository.getById(workoutId, userId, {
    include: { publishTargets: PUBLISHED_EVENT_TARGETS }
  })
  if (!workout) {
    throw createError({ statusCode: 404, message: 'Workout not found' })
  }

  const { importPlannedWorkouts } = await getPlannedWorkoutSyncSettings(userId)
  // The setting only decides about imported events.
  const includeImported = importPlannedWorkouts && !publishedOnly
  let isKeptEvent: boolean | undefined
  let isOfRace: boolean | undefined
  let removalPending = false
  if (assertCurrent) {
    ;({ isKeptEvent, isOfRace, removalPending } = await deleteCheckedWorkout(
      userId,
      workoutId,
      includeImported,
      assertCurrent
    ))
  } else {
    const removal = await planEventRemoval(
      prisma,
      userId,
      workout as DeletableWorkout,
      includeImported
    )
    ;({ isKeptEvent, isOfRace } = removal)
    const { eventId } = removal
    if (eventId) {
      if (isIntervalsEventId(eventId)) {
        // A removal that fails, or has no connection, is queued. When that fails too, the workout
        // stays and the athlete sees it.
        const { error } = await syncPlannedWorkoutToIntervals(
          'DELETE',
          { id: workout.id, externalId: eventId, rawJson: workout.rawJson },
          userId
        )
        removalPending = Boolean(error)
      } else {
        console.info(
          `[deletePlannedWorkoutForUser] skipping delete from Intervals.icu: ${workout.externalId} is not a valid Intervals ID`
        )
      }
    }
    if (isKeptEvent && !isOfRace) {
      await prisma.syncQueue.create({ data: hiddenWorkout(userId, workout) })
    }
    await plannedWorkoutRepository.delete(workoutId, userId)
  }

  await refreshFueling(userId, [workout.date], 'Delete')

  return {
    success: true,
    ...(removalPending ? { syncStatus: 'pending' } : {}),
    ...(isKeptEvent ? { staysInIntervals: true } : {}),
    message: removalPending
      ? 'Workout deleted. It will be removed from Intervals.icu automatically.'
      : isOfRace
        ? 'Workout deleted here. It belongs to a race in Intervals.icu, so the next sync brings it back unless the race is deleted.'
        : isKeptEvent
          ? 'Workout deleted here. It was imported, so it stays in Intervals.icu; syncing does not bring it back.'
          : 'Workout deleted successfully'
  }
}

/** Marks a planned workout as skipped. It stays on the calendar with its steps. */
export async function skipPlannedWorkoutForUser(
  userId: string,
  workoutId: string,
  assertCurrent?: AssertCurrent
) {
  const workout = await plannedWorkoutRepository.getById(workoutId, userId)
  if (!workout) {
    throw createError({ statusCode: 404, message: 'Planned workout not found' })
  }

  assertSessionAction(workout)

  const skipped = await plannedWorkoutRepository.update(
    workoutId,
    userId,
    { completed: false, completedManually: null, completionStatus: 'SKIPPED' },
    async (current, tx) => {
      assertCurrent?.(current)
      const recorded = await tx.workout.count({
        where: { plannedWorkoutId: workoutId, isDuplicate: false }
      })
      if (recorded > 0) {
        throw createError({
          statusCode: 409,
          message: 'A planned workout with a linked activity cannot be skipped. Unlink it first.'
        })
      }
      if (current.completed) {
        throw createError({
          statusCode: 409,
          message:
            'A planned workout that is marked as done cannot be skipped. Mark it as not done first.'
        })
      }
    }
  )

  await refreshStoredFuelingPlans(userId, [workout.date], 'PlannedWorkoutSkip')
  return skipped
}

/**
 * Sends what was held back while the workouts were skipped. The queue leaves out what nothing has
 * touched for a week, so without this a longer skip would keep them unpublished for good.
 */
export async function resumeHeldPublications(userId: string, workoutIds: string[]) {
  if (workoutIds.length === 0) return
  try {
    const { count } = await prisma.syncQueue.updateMany({
      where: {
        userId,
        entityType: 'planned_workout',
        entityId: { in: workoutIds },
        operation: { in: ['CREATE', 'UPDATE'] },
        status: 'PENDING'
      },
      data: { attempts: 0 }
    })
    if (count > 0) await dispatchTask('process-sync-queue', {})
  } catch (error) {
    console.error('Failed to resume the held Intervals.icu changes:', error)
  }
}

/**
 * Moves a workout to another day, or swaps it with the chosen workout of that day. With
 * `sourceDateInput`, the day the athlete saw it on, a workout that has moved since is refused. A
 * `startTime` replaces the workout's own.
 */
export async function movePlannedWorkoutForUser(
  userId: string,
  workoutId: string,
  targetDateInput: string,
  targetWorkoutId?: string,
  sourceDateInput?: string,
  startTime?: string | null,
  /** Also gets the workout to swap with, when there is one. */
  assertCurrent?: (current: CurrentSession, swapped?: CurrentSession) => void,
  /** Writes something else together with the move. */
  onSaved?: (tx: Prisma.TransactionClient) => Promise<void>
) {
  const targetDate = normalizePlannedWorkoutDate(targetDateInput)
  // Only the workout the athlete chose swaps places; without one, this is a plain move.
  const swapId = targetWorkoutId && targetWorkoutId !== workoutId ? targetWorkoutId : null
  const ids = swapId ? [workoutId, swapId] : [workoutId]

  const clearedDates: Date[] = []
  const { sourceDate, movedPublishedIds, reopenedIds } = await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId)
    // Overlapping moves take turns, in one order so that they cannot block each other for good.
    await tx.$queryRaw`
      SELECT "id" FROM "PlannedWorkout" WHERE "id" = ANY(${ids}) ORDER BY "id" FOR UPDATE`
    const workouts = await tx.plannedWorkout.findMany({
      where: { id: { in: ids }, userId },
      include: {
        completedWorkouts: { where: { isDuplicate: false }, select: { id: true }, take: 1 },
        publishTargets: PUBLISHED_EVENT_TARGETS
      }
    })
    const sourceWorkout = workouts.find((workout) => workout.id === workoutId)
    const swappedWorkout = workouts.find((workout) => workout.id === swapId)

    if (!sourceWorkout) {
      throw createError({ statusCode: 404, message: 'Workout not found' })
    }
    assertCurrent?.(sourceWorkout, swappedWorkout)
    if (
      sourceDateInput &&
      normalizePlannedWorkoutDate(sourceDateInput).getTime() !== sourceWorkout.date.getTime()
    ) {
      throw createError({
        statusCode: 409,
        message: 'This workout was rescheduled in the meantime. Check its new time and try again.'
      })
    }
    if (swapId) {
      if (!swappedWorkout) {
        throw createError({ statusCode: 404, message: 'Workout to swap with not found' })
      }
      if (swappedWorkout.date.getTime() !== targetDate.getTime()) {
        throw createError({
          statusCode: 409,
          message: 'The workout to swap with is no longer on that day.'
        })
      }
    }

    const sourceDate = sourceWorkout.date
    const dateChanged = sourceDate.getTime() !== targetDate.getTime()
    if (dateChanged) workouts.forEach(assertMovable)
    const move = async (workout: typeof sourceWorkout, date: Date, time?: string | null) =>
      tx.plannedWorkout.update({
        where: { id: workout.id },
        data: {
          date,
          ...(time !== undefined && { startTime: time }),
          ...(dateChanged && reopenIfSkipped(workout)),
          ...(dateChanged && (await trainingWeekAfterMove(tx, workout, date)))
        }
      })
    if (swappedWorkout) await move(swappedWorkout, sourceDate)
    await move(sourceWorkout, targetDate, startTime)
    await onSaved?.(tx)

    return {
      sourceDate,
      movedPublishedIds: dateChanged
        ? await markMovedPlannedWorkouts(tx, userId, { id: { in: ids } }, clearedDates)
        : [],
      reopenedIds: dateChanged ? workouts.filter(isHeldBySkip).map(({ id }) => id) : []
    }
  }, USER_LOCK_TRANSACTION)

  await publishActivityEvent(userId, {
    scope: 'calendar',
    entityType: 'bulk',
    reason: 'bulk_changed'
  })

  if (sourceDate.getTime() !== targetDate.getTime()) {
    await queueMovedPlannedWorkouts(userId, movedPublishedIds)
    await resumeHeldPublications(userId, reopenedIds)
    await refreshFueling(userId, [targetDate, sourceDate, ...clearedDates], 'Move')
  }

  return { success: true }
}
