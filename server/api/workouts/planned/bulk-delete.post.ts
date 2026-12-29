import { z } from 'zod/v3'
import type { Prisma } from '@prisma/client'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { publishActivityEvent } from '../../../utils/activity-realtime'
import { keepGoalDeadlines } from '../../../utils/goal-deadlines'
import { isIntervalsEventId } from '../../../utils/intervals'
import { formatDateUTC, getUserLocalDate, getUserTimezone } from '../../../utils/date'
import { NOT_TEMPLATE_WHERE } from '../../../utils/planned-sessions'
import { HIDDEN_RACE } from '../../../utils/hidden-race'
import { eventLastDay } from '../../../../shared/event-dates'
import {
  findPlannedWorkoutDates,
  refreshStoredFuelingPlans
} from '../../../utils/nutrition/refresh-stored-fueling'
import { calendarNoteRepository } from '../../../utils/repositories/calendarNoteRepository'
import { resetAnalysesOfNotes } from '../../../utils/services/wellnessEventService'
import { processQueuedRemovals } from '../../../utils/planned-workout-service'
import { deletePlannedWorkoutsAndQueueRemovals } from '../../../utils/published-event-removal'
import { lockUser, USER_LOCK_TRANSACTION } from '../../../utils/user-lock'
import { containsText } from '../../../../shared/text-filter'

const bodySchema = z.object({
  startDate: z.string().date(), // YYYY-MM-DD
  endDate: z.string().date(), // YYYY-MM-DD
  source: z.enum(['all', 'intervals', 'coach-wattz']).optional().default('all'),
  keyword: z.string().optional(), // Optional title filter
  preview: z.boolean().default(false),
  // The items of the preview. Only these are deleted, not what was added since.
  ids: z
    .object({
      plannedWorkouts: z.array(z.string()),
      events: z.array(z.string()),
      notes: z.array(z.string())
    })
    .optional()
})

type BulkDeleteSource = z.infer<typeof bodySchema>['source']

/**
 * Intervals.icu planned-workout IDs are strictly numeric. Local Coach Wattz
 * workouts use non-numeric IDs (ai-gen-*, ai_gen_*, adhoc-*, UUIDs and other
 * template IDs). Workouts generated locally and later synced adopt the numeric
 * Intervals ID, so the current externalId value is the source of truth.
 * Mirrors the orphan guard in intervalsService and future.delete.ts.
 */
export function isIntervalsPlannedExternalId(externalId: string): boolean {
  return /^\d+$/.test(externalId)
}

function buildTitleFilter(keyword: string | undefined) {
  return keyword ? containsText(keyword) : undefined
}

export function buildPlannedWorkoutBaseWhere(
  userId: string,
  start: Date,
  end: Date,
  keyword?: string
): Prisma.PlannedWorkoutWhereInput {
  const where: Prisma.PlannedWorkoutWhereInput = {
    userId,
    date: {
      gte: start,
      lte: end
    },
    ...NOT_TEMPLATE_WHERE
  }
  const title = buildTitleFilter(keyword)
  if (title) {
    where.title = title
  }
  return where
}

export function buildBulkDeleteEventWhere(
  userId: string,
  start: Date,
  end: Date,
  source: BulkDeleteSource,
  keyword?: string
): Prisma.EventWhereInput {
  const where: Prisma.EventWhereInput = {
    userId,
    date: {
      gte: start,
      lte: end
    }
  }
  if (source === 'intervals') {
    where.source = 'intervals'
  } else if (source === 'coach-wattz') {
    // Races added by hand have no source, which `not` alone doesn't match in SQL.
    where.OR = [{ source: null }, { source: { not: 'intervals' } }]
  }
  const title = buildTitleFilter(keyword)
  if (title) {
    where.title = title
  }
  return where
}

export function buildBulkDeleteNoteWhere(
  userId: string,
  start: Date,
  end: Date,
  source: BulkDeleteSource,
  keyword?: string
): Prisma.CalendarNoteWhereInput {
  const where: Prisma.CalendarNoteWhereInput = {
    userId,
    startDate: {
      gte: start,
      lte: end
    }
  }
  if (source === 'intervals') {
    where.source = 'intervals'
  } else if (source === 'coach-wattz') {
    where.source = { not: 'intervals' }
  }
  const title = buildTitleFilter(keyword)
  if (title) {
    where.title = title
  }
  return where
}

/**
 * PlannedWorkout.externalId is a required String, so Prisma has no valid
 * nullable filter for it. Source selection is applied in code against the
 * shared numeric-ID convention: numeric IDs belong to Intervals, non-numeric
 * IDs belong to Coach Wattz. `all` needs no selection step.
 */
export function selectPlannedWorkoutIdsForSource(
  rows: Array<{ id: string; externalId: string }>,
  source: BulkDeleteSource
): string[] {
  if (source === 'all') {
    return rows.map((row) => row.id)
  }
  const wantIntervals = source === 'intervals'
  return rows
    .filter((row) => isIntervalsPlannedExternalId(row.externalId) === wantIntervals)
    .map((row) => row.id)
}

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session || !session.user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const body = await readValidatedBody(event, (b) => bodySchema.parse(b))
  const userId = (session.user as any).id

  // Construct Date Objects (UTC Midnight)
  const start = new Date(body.startDate)
  const end = new Date(body.endDate)
  // Set end date to end of day
  end.setHours(23, 59, 59, 999)

  // Build Filters (typed Prisma inputs — no nullable-externalId or any-cast filters)
  const plannedWorkoutWhere = buildPlannedWorkoutBaseWhere(userId, start, end, body.keyword)
  const eventWhere = buildBulkDeleteEventWhere(userId, start, end, body.source, body.keyword)
  const noteWhere = buildBulkDeleteNoteWhere(userId, start, end, body.source, body.keyword)

  const loadPlannedIdsForSource = async (): Promise<string[]> => {
    const candidates = await prisma.plannedWorkout.findMany({
      where: plannedWorkoutWhere,
      select: { id: true, externalId: true }
    })
    return selectPlannedWorkoutIdsForSource(candidates, body.source)
  }

  // Preview Mode: Just Read (same selection rules as deletion)
  if (body.preview) {
    const [plannedIds, events, notes] = await Promise.all([
      loadPlannedIdsForSource(),
      prisma.event.findMany({ where: eventWhere, select: { id: true } }),
      prisma.calendarNote.findMany({ where: noteWhere, select: { id: true } })
    ])

    return {
      success: true,
      preview: true,
      counts: {
        plannedWorkouts: plannedIds.length,
        events: events.length,
        notes: notes.length,
        total: plannedIds.length + events.length + notes.length
      },
      ids: {
        plannedWorkouts: plannedIds,
        events: events.map((row) => row.id),
        notes: notes.map((row) => row.id)
      }
    }
  }

  // Execute Deletions in Transaction (same selection rules as preview)
  try {
    const previewed = body.ids && new Set(body.ids.plannedWorkouts)
    const plannedDeleteWhere: Prisma.PlannedWorkoutWhereInput =
      body.source === 'all'
        ? { ...plannedWorkoutWhere, ...(body.ids && { id: { in: body.ids.plannedWorkouts } }) }
        : {
            ...plannedWorkoutWhere,
            id: {
              in: (await loadPlannedIdsForSource()).filter((id) => !previewed || previewed.has(id))
            }
          }
    if (body.ids) {
      eventWhere.id = { in: body.ids.events }
      noteWhere.id = { in: body.ids.notes }
    }

    const today = formatDateUTC(getUserLocalDate(await getUserTimezone(userId)))
    // A race fuels its day also without a planned workout.
    const removedDates = [
      ...(await findPlannedWorkoutDates(plannedDeleteWhere)),
      ...(await prisma.event.findMany({ where: eventWhere, select: { date: true } })).map(
        ({ date }) => date
      )
    ]

    const [deletedWorkouts, deletedEvents, deletedNotes, queuedRaces] = await prisma.$transaction(
      async (tx) => {
        await lockUser(tx, userId)
        const races = await tx.event.findMany({
          where: { userId, source: 'intervals' },
          select: { externalId: true, date: true, endDate: true }
        })
        const pastRaceIds = races
          .filter((race) => eventLastDay(race) < today)
          .flatMap(({ externalId }) => externalId ?? [])
        const workouts = await deletePlannedWorkoutsAndQueueRemovals(
          tx,
          userId,
          plannedDeleteWhere,
          { keptEventIds: pastRaceIds, hideImported: true }
        )
        // Or the next import would bring them back. A coming race is removed from Intervals.icu, as
        // when it is deleted on its own. Past ones are the athlete's history there and only stay away.
        const importedRaces = await tx.event.findMany({
          where: { AND: [eventWhere, { source: 'intervals' }] },
          select: { id: true, externalId: true, date: true, endDate: true }
        })
        const raceRemovals = importedRaces
          .filter(({ externalId }) => isIntervalsEventId(externalId))
          .map(({ id, externalId, ...days }) => ({
            userId,
            entityId: id,
            payload: { id, externalId },
            attempts: 0,
            ...(eventLastDay(days) < today
              ? { ...HIDDEN_RACE, completedAt: new Date() }
              : { entityType: 'racing_event', operation: 'DELETE', status: 'PENDING' })
          }))
        if (raceRemovals.length > 0) await tx.syncQueue.createMany({ data: raceRemovals })
        const events = await keepGoalDeadlines(
          userId,
          eventWhere,
          () => tx.event.deleteMany({ where: eventWhere }),
          tx
        )
        const removedNotes = await calendarNoteRepository.rememberDeletion(tx, userId, noteWhere)
        const notes = await tx.calendarNote.deleteMany({ where: noteWhere })
        await resetAnalysesOfNotes(userId, removedNotes, [], tx)
        const queued = raceRemovals.filter(({ status }) => status === 'PENDING').length
        return [workouts, events, notes, queued] as const
      },
      USER_LOCK_TRANSACTION
    )
    await publishActivityEvent(userId, {
      scope: 'calendar',
      entityType: 'bulk',
      reason: 'bulk_changed'
    })
    await processQueuedRemovals(deletedWorkouts.queued + queuedRaces)

    await refreshStoredFuelingPlans(userId, removedDates, 'PlannedBulkDelete', {
      includePast: true
    })

    return {
      success: true,
      preview: false,
      deleted: {
        plannedWorkouts: deletedWorkouts.deleted.count,
        events: deletedEvents.count,
        notes: deletedNotes.count,
        total: deletedWorkouts.deleted.count + deletedEvents.count + deletedNotes.count
      },
      // Imported ones, which are only hidden here
      stayInIntervals: deletedWorkouts.hidden
    }
  } catch (error) {
    console.error('Bulk delete failed:', error)
    throw createError({ statusCode: 500, statusMessage: 'Failed to delete items' })
  }
})
