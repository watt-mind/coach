import type { PlannedWorkout, PlanProposal, Prisma } from '@prisma/client'
import { createError, isError } from 'h3'
import { isUnwellEvent } from '../../shared/journey-events'
import { isMovedToOtherSport } from '../../shared/workout-support-matrix'
import { getStressScore, WORKOUT_LOAD_SELECT } from '../../shared/training-load'
import { isActivitySyncFailing } from './activity-source-status'
import { getCalendarNoteDisplayEndDate } from './calendar-notes'
import {
  formatDateUTC,
  formatUserTime,
  getStartOfDaysAgoUTC,
  getTimestampDateKey,
  getUserLocalDate
} from './date'
import { prisma } from './db'
import { loadEventDays } from './event-schedule'
import { refreshStoredFuelingPlans } from './nutrition/refresh-stored-fueling'
import {
  buildPlanProposal,
  isUnwell,
  NEXT_DAYS,
  PAST_DAYS,
  type PlanChange,
  type PlanProposalKind,
  type PlanSession
} from './plan-proposal-rules'
import { findUpcomingPlanStart } from './plans/plan-of-day'
import { supersedeActiveStructureGenerationRuns } from './structure-generation-run'
import {
  buildStructureEditFields,
  hasStructuredWorkoutContent
} from './planned-workout-structure-sync'
import {
  movePlannedWorkoutForUser,
  resumeHeldPublications,
  updatePlannedWorkoutForUser
} from './planned-workout-service'
import {
  isAwayDay,
  isKeySession,
  isUnwellDay,
  KEY_TSS,
  matchRecordings,
  missedSessions,
  sessionsDoneUnlinked
} from './proactive-alerts'
import { COMPLETED_WITHOUT_RECORDING, NOT_NOTE_WHERE } from './planned-sessions'
import { OPEN_PLANNED_WORKOUT_WHERE } from './recommendation-guardrails'
import type { CurrentSession } from './repositories/plannedWorkoutRepository'
import { availabilityRepository } from './repositories/availabilityRepository'
import { findStartTime } from './start-time-slots'
import { hasHandSetMark } from './template-load'
import { lockUser, USER_LOCK_TRANSACTION } from './user-lock'

const DAY_MS = 24 * 60 * 60 * 1000
const UNDO_MS = DAY_MS
/** Longer than it takes to make every change, with a slow Intervals.icu. */
const ACCEPT_LIMIT_MS = 15 * 60 * 1000
/** Longer than a single change takes: an undo notes each one that it has taken back. */
const UNDO_LIMIT_MS = 5 * 60 * 1000
/** After an answer the same kind of proposal waits this long. */
const COOLDOWN_DAYS = 7
/** After accepted days off, since the athlete may still be ill when they are over. */
const COOLDOWN_DAYS_AFTER_REST = 3
const MONTH_DAYS = 28

const plusDays = (day: Date, days: number) => new Date(day.getTime() + days * DAY_MS)
const changesOf = ({ changes }: Pick<PlanProposal, 'changes'>) => changes as unknown as PlanChange[]
/** An acceptance that stopped midway left out the rest. Rows from before this was noted keep all. */
const madeChangesOf = (proposal: Pick<PlanProposal, 'changes'>) =>
  changesOf(proposal).filter(({ isMade }) => isMade !== false)

/** Every day of a stored period. */
function daysBetween(first: Date, last: Date) {
  const days: string[] = []
  for (let day = first; day <= last; day = plusDays(day, 1)) days.push(formatDateUTC(day))
  return days
}

async function loadProposalInputs(userId: string, timezone: string, now: Date) {
  const today = getUserLocalDate(timezone, now)
  const from = plusDays(today, -PAST_DAYS)
  const until = plusDays(today, NEXT_DAYS)
  const [sessions, workouts, wellness, notes, eventDays, availability, logged] = await Promise.all([
    prisma.plannedWorkout.findMany({
      where: {
        userId,
        OR: [
          { date: { gte: from, lte: until }, ...OPEN_PLANNED_WORKOUT_WHERE },
          {
            date: { gte: plusDays(today, -MONTH_DAYS), lte: until },
            ...NOT_NOTE_WHERE,
            ...COMPLETED_WITHOUT_RECORDING
          }
        ]
      },
      select: {
        id: true,
        completed: true,
        date: true,
        title: true,
        type: true,
        category: true,
        durationSec: true,
        tss: true,
        workIntensity: true,
        startTime: true,
        trainingWeek: {
          select: {
            endDate: true,
            block: { select: { plan: { select: { status: true, isTemplate: true } } } }
          }
        }
      },
      // The changes are listed and made in this order.
      orderBy: [{ date: 'asc' }, { startTime: 'asc' }, { id: 'asc' }]
    }),
    prisma.workout.findMany({
      where: {
        userId,
        isDuplicate: false,
        date: { gte: getStartOfDaysAgoUTC(timezone, MONTH_DAYS, now) }
      },
      select: {
        date: true,
        type: true,
        durationSec: true,
        ...WORKOUT_LOAD_SELECT,
        plannedWorkoutId: true,
        plannedWorkout: {
          select: { type: true, durationSec: true, tss: true, workIntensity: true }
        }
      }
    }),
    prisma.wellness.findMany({
      where: { userId, date: { gte: from, lte: today } },
      select: { date: true, tags: true, injury: true }
    }),
    prisma.calendarNote.findMany({
      where: {
        userId,
        category: { in: ['SICK', 'INJURED', 'HOLIDAY'] },
        startDate: { lte: until },
        OR: [{ startDate: { gte: from } }, { endDate: { gte: from } }]
      },
      select: { category: true, startDate: true, endDate: true, source: true, rawJson: true }
    }),
    loadEventDays(prisma, userId, from, plusDays(until, 1)),
    availabilityRepository.getFullSchedule(userId),
    prisma.athleteJourneyEvent.findMany({
      where: {
        userId,
        timestamp: { gte: getStartOfDaysAgoUTC(timezone, PAST_DAYS, now), lte: now }
      },
      select: { timestamp: true, category: true, eventType: true }
    })
  ])

  const planned = sessions.filter(({ completed }) => !completed)
  const doneByHand = sessions.filter(({ completed, type }) => completed && type !== 'Rest')
  const activitySyncFailed = await isActivitySyncFailing(userId, now)

  const localDay = ({ date }: { date: Date }) => getTimestampDateKey(date, timezone)
  const startOfToday = getStartOfDaysAgoUTC(timezone, 0, now)
  const weekStart = getStartOfDaysAgoUTC(timezone, PAST_DAYS, now)
  const lastMonth = workouts.filter(({ date }) => date < startOfToday)
  const lastWeek = lastMonth.filter(({ date }) => date >= weekStart)
  const trainedDays = new Set(workouts.map(localDay))
  const unplanned = workouts
    .filter((w) => !w.plannedWorkoutId)
    .map((w) => ({ ...w, day: localDay(w) }))
  const idsOf = (sessions: typeof planned) => new Set(sessions.map(({ id }) => id))
  // The load of one with a workout that is just not linked is that of the workout.
  const { recorded, left } = matchRecordings(doneByHand, planned, unplanned)
  // What was done for a session of today is no missed one that was moved.
  const ofToday = planned.filter(({ date }) => date.getTime() === today.getTime())
  const { left: notOfToday } = matchRecordings(ofToday, [], left)
  const recordedIds = new Set(recorded.map(({ id }) => id))
  const loadByHand = (since: Date) =>
    doneByHand
      .filter(({ id, date }) => date >= since && date < today && !recordedIds.has(id))
      .reduce((total, { tss }) => total + (tss ?? 0), 0)
  const [hour, minute] = formatUserTime(now, timezone, 'HH:mm').split(':').map(Number)
  const periodOf = (note: (typeof notes)[number]) => {
    const endDate = getCalendarNoteDisplayEndDate(note)
    const first = new Date(formatDateUTC(note.startDate))
    return { first, last: endDate ? new Date(formatDateUTC(endDate)) : first }
  }
  const daysOf = (some: typeof notes) =>
    some.flatMap((note) => {
      const { first, last } = periodOf(note)
      return daysBetween(first < from ? from : first, last > until ? until : last)
    })
  // A later note does not make anyone ill or away yet.
  const begun = notes.filter(({ startDate }) => startDate < plusDays(today, 1))
  const notedUnwell = notes.filter(({ category }) => category !== 'HOLIDAY')

  // Until the active plan starts, the sessions of the plan it replaced are the athlete's training.
  const nextPlanStart = planned.some(
    ({ trainingWeek }) => trainingWeek?.block.plan.status === 'ARCHIVED'
  )
    ? await findUpcomingPlanStart(prisma, userId, today)
    : null

  return {
    today,
    planSessions: planned.flatMap(({ trainingWeek, ...session }) => {
      // It may be done, but not imported yet.
      if (activitySyncFailed && session.date < today) return []
      const plan = trainingWeek?.block.plan
      if (!plan || plan.isTemplate) return []
      const { endDate } = trainingWeek!
      if (plan.status === 'ACTIVE') return [{ ...session, weekEnd: endDate }]
      if (plan.status !== 'ARCHIVED' || !nextPlanStart || session.date >= nextPlanStart) return []
      const lastDay = plusDays(nextPlanStart, -1)
      return [{ ...session, weekEnd: endDate < lastDay ? endDate : lastDay }]
    }),
    plannedDays: new Set(
      planned.filter(({ type }) => type !== 'Rest').map(({ date }) => formatDateUTC(date))
    ),
    missedIds: idsOf(
      missedSessions(
        planned.filter(({ date }) => date < today),
        notOfToday
      )
    ),
    doneIds: idsOf(sessionsDoneUnlinked(planned, left)),
    trainedDays,
    doneByHandDays: new Set(doneByHand.map(({ date }) => formatDateUTC(date))),
    hardDays: new Set([
      ...planned
        .filter((s) => s.date >= today && isKeySession(s))
        .map((s) => formatDateUTC(s.date)),
      ...doneByHand.filter(isKeySession).map((s) => formatDateUTC(s.date)),
      ...workouts
        .filter(
          (workout) =>
            getStressScore(workout) >= KEY_TSS ||
            (workout.plannedWorkout && isKeySession(workout.plannedWorkout))
        )
        .map(localDay)
    ]),
    unwellDays: new Set([
      ...wellness.filter(isUnwellDay).map(({ date }) => formatDateUTC(date)),
      ...logged
        .filter(isUnwellEvent)
        .map(({ timestamp }) => getTimestampDateKey(timestamp, timezone)),
      ...daysOf(begun.filter(({ category }) => category !== 'HOLIDAY'))
    ]),
    notedUnwellDays: new Set(daysOf(notedUnwell)),
    // A note for a single day says when it began, not how long it lasts.
    unwellEnds: new Set(
      notedUnwell
        .map(periodOf)
        .filter(({ first, last }) => last > first)
        .map(({ last }) => formatDateUTC(last))
    ),
    isAway:
      wellness.some(isAwayDay) ||
      daysOf(begun.filter(({ category }) => category === 'HOLIDAY')).length > 0,
    blockedDays: new Set(daysOf(notes)),
    eventDays,
    findStart: (session: PlanSession, date: Date) =>
      findStartTime(
        availability,
        date,
        session,
        date.getTime() === today.getTime() ? hour! * 60 + minute! : 0
      ),
    weekTss:
      lastWeek.reduce((total, workout) => total + getStressScore(workout), 0) + loadByHand(from),
    monthTss:
      lastMonth.reduce((total, workout) => total + getStressScore(workout), 0) +
      loadByHand(plusDays(today, -MONTH_DAYS))
  }
}

/** The proposal with the load of every session, so that accepting it notices a later edit. */
function proposalFor(inputs: Awaited<ReturnType<typeof loadProposalInputs>>) {
  const proposal = buildPlanProposal(inputs)
  if (!proposal) return null
  const changes = proposal.changes.map((change) => {
    const session = inputs.planSessions.find(({ id }) => id === change.workoutId)!
    return { ...change, fromSec: session.durationSec, fromTss: session.tss } as PlanChange
  })
  return { ...proposal, changes }
}

type CurrentWorkout = Pick<
  PlannedWorkout,
  | 'id'
  | 'date'
  | 'startTime'
  | 'type'
  | 'durationSec'
  | 'tss'
  | 'structureHash'
  | 'lastStructureEditSource'
  | 'completed'
  | 'completionStatus'
  | 'structuredWorkout'
> & { completedWorkouts: { id: string }[] }

/** Whether the session is skipped or done, also by a recording that was only just matched. */
const isSettled = (workout: Omit<CurrentWorkout, 'id'>) =>
  workout.completed ||
  workout.completionStatus === 'SKIPPED' ||
  workout.completedWorkouts.length > 0

function matchesLoad(change: PlanChange, workout: Pick<PlannedWorkout, 'durationSec' | 'tss'>) {
  return (
    (change.fromSec === undefined || workout.durationSec === change.fromSec) &&
    (change.fromTss === undefined || workout.tss === change.fromTss)
  )
}

/** Whether nothing the proposal builds on has changed since. */
function stillFits(changes: PlanChange[], workouts: CurrentWorkout[], today: string) {
  return changes.every((change) => {
    const workout = workouts.find(({ id }) => id === change.workoutId)
    if (!workout || isSettled(workout)) return false
    if (formatDateUTC(workout.date) !== change.date) return false
    // A session to shorten gets its suggestion from the load it has now.
    if (
      !matchesLoad(
        change,
        change.action === 'SHORTEN' ? { ...workout, tss: change.fromTss } : workout
      )
    )
      return false
    return (change.action === 'MOVE' ? change.to : change.date) >= today
  })
}

const findWorkouts = (userId: string, changes: PlanChange[]) =>
  prisma.plannedWorkout.findMany({
    where: { userId, id: { in: changes.map(({ workoutId }) => workoutId) } },
    select: {
      id: true,
      date: true,
      startTime: true,
      type: true,
      durationSec: true,
      tss: true,
      structureHash: true,
      lastStructureEditSource: true,
      structuredWorkout: true,
      completed: true,
      completionStatus: true,
      syncStatus: true,
      completedWorkouts: { where: { isDuplicate: false }, select: { id: true }, take: 1 }
    }
  })

/**
 * A session that a proposal shortens: what that replaces besides the duration, and once it is
 * done, what it made of the session.
 */
type ShortenedSession = Pick<
  PlannedWorkout,
  'id' | 'managedBy' | 'distanceMeters' | 'structuredWorkout'
> & {
  durationSec?: number | null
  tss?: number | null
  trainingWeekId?: string | null
  after?: Pick<PlannedWorkout, 'tss' | 'structureHash'>
} & Partial<SessionContent>

/** What an athlete can edit of a session and shortening leaves alone. */
type SessionContent = Pick<
  PlannedWorkout,
  'title' | 'description' | 'type' | 'fuelingStrategy' | 'startTime'
>

const shortenedIds = (changes: PlanChange[]) =>
  changes.filter(({ action }) => action === 'SHORTEN').map(({ workoutId }) => workoutId)

const shortenedOf = ({ before }: Pick<PlanProposal, 'before'>) =>
  (before ?? []) as unknown as ShortenedSession[]

/** Whether the load is another one than was calculated for the generated steps. */
function hasEnteredLoad({
  tss,
  structuredWorkout
}: Pick<PlannedWorkout, 'tss' | 'structuredWorkout'>) {
  const rated = (structuredWorkout as any)?.loadRating?.tss
  return (
    hasHandSetMark(structuredWorkout) ||
    (typeof rated === 'number' && (rated || null) !== (tss || null))
  )
}

/** Whether nobody has done or changed the session since the accepted change was made. */
function isAsAccepted(
  change: PlanChange,
  workout: Omit<CurrentWorkout, 'id'>,
  shortened: ShortenedSession[]
) {
  if (workout.completed || workout.completedWorkouts.length > 0) return false
  const date = formatDateUTC(workout.date)
  if (change.action === 'MOVE') {
    if (change.startTime !== undefined && workout.startTime !== change.startTime) return false
    return date === change.to && workout.completionStatus !== 'SKIPPED'
  }
  if (date !== change.date) return false
  if (change.action === 'SKIP') return workout.completionStatus === 'SKIPPED'
  const session = shortened.find(({ id }) => id === change.workoutId)
  if (workout.completionStatus === 'SKIPPED' || workout.durationSec !== change.toSec) return false
  if (!session) return true
  // Another sport keeps duration and load, but its old values are none for the new one
  if (session.type !== undefined && isMovedToOtherSport(session.type, workout.type)) return false
  // Steps that were only generated since, with their own load, are not an edit.
  // Removing the steps for another sport also counts as an edit by the AI, so they have to be there.
  if (
    !session.structuredWorkout &&
    hasStructuredWorkoutContent(workout.structuredWorkout) &&
    workout.lastStructureEditSource === 'AI'
  ) {
    return !hasEnteredLoad(workout)
  }
  // Not noted by an older version that was cut off: only the load can tell of an edit
  if (!session.after) return change.toTss === null || workout.tss === change.toTss
  return workout.tss === session.after.tss && workout.structureHash === session.after.structureHash
}

/** The changes of an accepted proposal that can still be taken back. */
function undoableChanges(
  changes: PlanChange[],
  workouts: CurrentWorkout[],
  shortened: ShortenedSession[]
) {
  return changes.filter((change) => {
    const workout = workouts.find(({ id }) => id === change.workoutId)
    return Boolean(workout) && isAsAccepted(change, workout!, shortened)
  })
}

/**
 * Whether both change the same sessions in the same way, whatever their load is now. A session with
 * another title or sport is no longer the one that the athlete was shown. The start
 * time of a moved session depends on the hour at which the offer is made.
 */
function isSameOffer(
  offered: PlanChange[],
  current: PlanChange[],
  { sameSessionsOnly = false }: { sameSessionsOnly?: boolean } = {}
) {
  const key = (change: PlanChange) =>
    [
      change.workoutId,
      ...(sameSessionsOnly ? [] : [change.title, change.type]),
      change.action,
      change.date,
      ...(change.action === 'MOVE' ? [change.to] : []),
      ...(change.action === 'MOVE' && !sameSessionsOnly ? [change.fromTime, change.startTime] : []),
      ...(change.action === 'SHORTEN' ? [change.fromSec, change.toSec] : [])
    ].join()
  const keys = new Set(current.map(key))
  return offered.length === current.length && offered.every((change) => keys.has(key(change)))
}

/**
 * The changes that the proposal comes to now, or null when it no longer fits. Those of an illness
 * follow how long it lasts, and a moved session needs a start that is still to come, so they can
 * differ from the ones that were offered.
 */
async function acceptableChanges(userId: string, timezone: string, proposal: PlanProposal) {
  const changes = changesOf(proposal)
  const now = new Date()
  if (proposal.kind === 'UNWELL') {
    // An older one was about another illness.
    if (proposal.createdAt < plusDays(now, -COOLDOWN_DAYS)) return null
    const current = proposalFor(await loadProposalInputs(userId, timezone, now))
    return current?.kind === 'UNWELL' ? current.changes : null
  }
  const workouts = await findWorkouts(userId, changes)
  // First, since an old suggestion that nobody answered is checked each time Today opens.
  if (!stillFits(changes, workouts, getTimestampDateKey(now, timezone))) return null
  const inputs = await loadProposalInputs(userId, timezone, now)
  if (isUnwell(inputs)) return null
  const current = proposalFor(inputs)
  if (current?.kind !== proposal.kind) return null
  if (
    proposal.kind === 'MISSED' &&
    !isSameOffer(changes, current.changes, { sameSessionsOnly: true })
  ) {
    return null
  }
  return current.changes
}

/**
 * Takes an open proposal back and offers `changes` instead, if there are any. They get an id of
 * their own, so that accepting never makes changes that the athlete has not seen.
 */
async function replaceProposal({ id, userId, kind }: PlanProposal, changes: PlanChange[] | null) {
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.planProposal.updateMany({
      where: { id, status: 'OPEN' },
      data: { status: 'EXPIRED' }
    })
    // Answered or replaced in the meantime.
    if (count > 0 && changes) {
      await tx.planProposal.create({
        data: { userId, kind, changes: changes as unknown as Prisma.InputJsonValue }
      })
    }
  })
}

/**
 * An accepted proposal has no `answeredAt` while its changes are still being made: an undo at the
 * same time would leave the plan half changed. After a while the server must have stopped midway,
 * and what it had changed can be undone. So can the rest after an undo that stopped midway.
 */
function canUndo({ status, answeredAt, updatedAt }: PlanProposal) {
  if (status !== 'ACCEPTED' && status !== 'UNDOING') return false
  const limit = status === 'UNDOING' ? UNDO_LIMIT_MS : answeredAt ? 0 : ACCEPT_LIMIT_MS
  if (limit && updatedAt.getTime() > Date.now() - limit) return false
  return (limit ? updatedAt : answeredAt!).getTime() > Date.now() - UNDO_MS
}

interface CurrentPlanProposal {
  id: string
  kind: PlanProposalKind
  status: 'OPEN' | 'ACCEPTED'
  changes: PlanChange[]
}

/** What Today shows: the open proposal, or the accepted one while it can be undone. */
export async function getCurrentPlanProposal(
  userId: string,
  timezone: string
): Promise<CurrentPlanProposal | null> {
  const proposal = await prisma.planProposal.findFirst({
    where: { userId },
    orderBy: { createdAt: 'desc' }
  })
  if (!proposal) return null
  let changes = changesOf(proposal)
  if (proposal.status === 'OPEN') {
    const acceptable = await acceptableChanges(userId, timezone, proposal)
    if (!acceptable) return null
    if (!isSameOffer(changes, acceptable)) {
      await replaceProposal(proposal, acceptable)
      return getCurrentPlanProposal(userId, timezone)
    }
    changes = acceptable
  } else {
    if (await finishStoppedUndo(userId, proposal)) return null
    if (!canUndo(await finishStoppedAcceptance(userId, proposal))) return null
    const workouts = await findWorkouts(userId, changes)
    changes = undoableChanges(madeChangesOf(proposal), workouts, shortenedOf(proposal))
    if (!changes.length) return null
  }
  return {
    id: proposal.id,
    kind: proposal.kind as PlanProposalKind,
    status: proposal.status === 'OPEN' ? 'OPEN' : 'ACCEPTED',
    changes
  }
}

/**
 * Prepares today's proposal for an athlete. Returns its kind when it is one to tell them about,
 * which a proposal that only replaces yesterday's unanswered one is not.
 */
export async function preparePlanProposal(
  userId: string,
  timezone: string,
  now: Date
): Promise<{ created: PlanProposalKind | null; announce: boolean }> {
  const none = { created: null, announce: false }
  const today = getTimestampDateKey(now, timezone)
  const recent = await prisma.planProposal.findMany({
    where: {
      userId,
      createdAt: { gte: plusDays(now, -COOLDOWN_DAYS) }
    },
    orderBy: { createdAt: 'desc' }
  })
  if (recent.some(({ createdAt }) => getTimestampDateKey(createdAt, timezone) === today))
    return none
  let isUndoOffered = false
  for (const earlier of recent) {
    if (await finishStoppedUndo(userId, earlier)) continue
    if (canUndo(await finishStoppedAcceptance(userId, earlier))) isUndoOffered = true
  }
  // A new proposal would take the place of the one that can still be undone.
  if (isUndoOffered) return none

  const proposal = proposalFor(await loadProposalInputs(userId, timezone, now))
  if (!proposal) return none
  const restedUntil = plusDays(now, -COOLDOWN_DAYS_AFTER_REST)
  const sameKind = recent.filter(
    ({ kind, status, createdAt }) =>
      kind === proposal.kind &&
      !(kind === 'UNWELL' && status === 'ACCEPTED' && createdAt < restedUntil)
  )
  if (sameKind.some(({ status }) => status !== 'OPEN' && status !== 'EXPIRED')) return none

  const stored = await prisma.$transaction(async (tx) => {
    // A run at the same time may have stored one since the list above was read.
    await lockUser(tx, userId)
    const latest = await tx.planProposal.findFirst({
      where: { userId, createdAt: { gte: plusDays(now, -COOLDOWN_DAYS) } },
      orderBy: { createdAt: 'desc' },
      select: { id: true }
    })
    if (latest?.id !== recent[0]?.id) return false
    await tx.planProposal.updateMany({
      where: { userId, status: 'OPEN' },
      data: { status: 'EXPIRED' }
    })
    await tx.planProposal.create({
      data: {
        userId,
        kind: proposal.kind,
        changes: proposal.changes as unknown as Prisma.InputJsonValue
      }
    })
    return true
  }, USER_LOCK_TRANSACTION)
  if (!stored) return none
  return { created: proposal.kind, announce: sameKind.length === 0 }
}

async function setSkipped(
  userId: string,
  { workoutId, date, fromSec, fromTss }: PlanChange,
  skipped: boolean,
  onSaved?: OnSaved
) {
  const { count } = await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId)
    const result = await tx.plannedWorkout.updateMany({
      where: {
        id: workoutId,
        userId,
        date: new Date(date),
        completed: { not: true },
        completionStatus: skipped ? { not: 'SKIPPED' } : 'SKIPPED',
        completedWorkouts: { none: { isDuplicate: false } },
        ...(skipped && { durationSec: fromSec, tss: fromTss })
      },
      data: { completionStatus: skipped ? 'SKIPPED' : 'PENDING' }
    })
    if (result.count > 0) await onSaved?.(tx)
    return result
  }, USER_LOCK_TRANSACTION)
  if (count === 0) throw new OutdatedProposal()
  if (!skipped) await resumeHeldPublications(userId, [workoutId])
}

/** A workout that was never published stays in Coach Watts only. */
const KEEP_LOCAL = { publishLocal: false }

class OutdatedProposal extends Error {
  constructor() {
    super(STALE.message)
  }
}

/** Runs in the transaction of a change, with what shortening made of the session. */
type OnSaved = (tx: Prisma.TransactionClient, after?: ShortenedSession['after']) => Promise<void>

async function applyChange(
  userId: string,
  change: PlanChange,
  onSaved?: OnSaved,
  /** The steps that an undo would bring back, of a session to shorten. */
  notedHash?: string | null
) {
  const assertCurrent = (current: CurrentSession) => {
    const isSame = formatDateUTC(current.date) === change.date && matchesLoad(change, current)
    const isNoted = notedHash === undefined || current.structureHash === notedHash
    if (!isSame || !isNoted || isSettled(current)) throw new OutdatedProposal()
  }
  if (change.action === 'SKIP') return setSkipped(userId, change, true, onSaved)
  if (change.action === 'MOVE') {
    return movePlannedWorkoutForUser(
      userId,
      change.workoutId,
      change.to,
      undefined,
      change.date,
      change.startTime,
      assertCurrent,
      onSaved
    )
  }
  return updatePlannedWorkoutForUser(
    userId,
    change.workoutId,
    {
      durationSec: change.toSec,
      ...(change.toTss !== null && { tss: change.toTss })
    },
    {
      ...KEEP_LOCAL,
      assertCurrent,
      isLoadEntered: false,
      onSaved: onSaved && (({ tss, structureHash }, tx) => onSaved(tx, { tss, structureHash }))
    }
  )
}

async function undoChange(userId: string, change: PlanChange, shortened: ShortenedSession[]) {
  if (change.action === 'SKIP') return setSkipped(userId, change, false)
  // Another device can change the session until the moment that this is saved.
  const assertCurrent = (current: CurrentSession) => {
    if (!isAsAccepted(change, current, shortened)) throw new OutdatedProposal()
  }
  if (change.action === 'MOVE') {
    return movePlannedWorkoutForUser(
      userId,
      change.workoutId,
      change.date,
      undefined,
      change.to,
      change.fromTime,
      assertCurrent
    )
  }
  const { workoutId } = change
  const before = shortened.find(({ id }) => id === workoutId)
  const fromSec = before?.durationSec ?? change.fromSec
  const fromTss = before?.tss === undefined ? change.fromTss : before.tss
  // A session whose content the athlete changed since stays theirs, so that the plan keeps it.
  const restoreOwner = async (tx: Prisma.TransactionClient) => {
    if (!before) return
    const { managedBy, title, description, type, fuelingStrategy, startTime } = before
    // So does one that was taken out of its week.
    const { trainingWeekId } = before
    const noted = { title, description, type, fuelingStrategy, startTime, trainingWeekId }
    // Prisma leaves out an undefined condition. Older suggestions did not note all of these, so
    // nothing tells whether the athlete changed the session.
    if (Object.values(noted).includes(undefined)) return
    await tx.plannedWorkout.updateMany({
      where: { id: workoutId, userId, ...noted },
      data: { managedBy }
    })
  }
  if (before?.structuredWorkout) {
    const { structuredWorkout, distanceMeters, after } = before
    await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      const current = await tx.plannedWorkout.findFirst({
        where: { id: workoutId, userId },
        select: { type: true }
      })
      if (before.type !== undefined && isMovedToOtherSport(before.type, current?.type)) {
        throw new OutdatedProposal()
      }
      // A generation that still runs would write over the steps.
      await supersedeActiveStructureGenerationRuns(workoutId, tx)
      // Stretching the shortened steps again would leave them a second off.
      const { count } = await tx.plannedWorkout.updateMany({
        where: {
          id: workoutId,
          userId,
          date: new Date(change.date),
          durationSec: change.toSec,
          type: current?.type,
          completed: { not: true },
          completedWorkouts: { none: { isDuplicate: false } },
          ...(after ?? (change.toTss !== null && { tss: change.toTss }))
        },
        data: {
          ...buildStructureEditFields(structuredWorkout, 'USER'),
          structureRevision: { increment: 1 },
          generationRevision: { increment: 1 },
          distanceMeters,
          durationSec: fromSec,
          tss: fromTss
        }
      })
      if (count === 0) throw new OutdatedProposal()
      await restoreOwner(tx)
    }, USER_LOCK_TRANSACTION)
    // Updates Intervals.icu and the nutrition targets.
    return updatePlannedWorkoutForUser(userId, workoutId, {}, KEEP_LOCAL)
  }
  await updatePlannedWorkoutForUser(
    userId,
    workoutId,
    { durationSec: fromSec, tss: fromTss },
    {
      ...KEEP_LOCAL,
      assertCurrent,
      isLoadEntered: false,
      // The edit made the session the athlete's own, which the plan then no longer touches.
      onSaved: (_saved, tx) => restoreOwner(tx)
    }
  )
}

const STALE = {
  statusCode: 409,
  message: 'Your plan has changed in the meantime, so this suggestion no longer fits.'
}

/** Only one answer wins, also with two devices or a double tap. */
async function claim(
  proposal: PlanProposal,
  status: string,
  answeredAt: Date | null = new Date(),
  data: Prisma.PlanProposalUpdateManyMutationInput = {}
) {
  const { count } = await prisma.planProposal.updateMany({
    where: {
      id: proposal.id,
      status: proposal.status,
      // Going on with an undo keeps the status, so only this tells that nobody else has.
      ...(proposal.status === status && { updatedAt: proposal.updatedAt })
    },
    data: { ...data, status, answeredAt }
  })
  if (count === 0) throw createError(STALE)
}

/**
 * Makes the changes one after the other. When one fails, it and those already made are taken back,
 * so that the plan is never left half changed. A refused change saved nothing, so there is nothing
 * of it to take back.
 */
async function runChanges(
  userId: string,
  changes: PlanChange[],
  run: (change: PlanChange) => Promise<unknown>,
  revert: (change: PlanChange) => Promise<unknown>
) {
  const started: PlanChange[] = []
  try {
    for (const change of changes) {
      started.push(change)
      await run(change)
    }
  } catch (error) {
    // Else the one that failed too: it may have been saved before the failure.
    if (error instanceof OutdatedProposal || (isError(error) && error.statusCode < 500))
      started.pop()
    for (const change of started.reverse()) {
      await revert(change).catch((revertError) =>
        console.error('[PlanProposal] Could not take back a change:', revertError)
      )
    }
    throw error
  } finally {
    const skippedDates = started.flatMap((change) =>
      change.action === 'SKIP' ? [new Date(change.date)] : []
    )
    if (skippedDates.length) await refreshStoredFuelingPlans(userId, skippedDates, 'PlanProposal')
  }
}

async function acceptProposal(userId: string, timezone: string, proposal: PlanProposal) {
  const changes = await acceptableChanges(userId, timezone, proposal)
  if (!changes || !isSameOffer(changesOf(proposal), changes)) {
    await replaceProposal(proposal, changes)
    throw createError(STALE)
  }
  const where = { userId, id: { in: shortenedIds(changes) } }
  const stored = await prisma.plannedWorkout.findMany({
    where,
    select: {
      id: true,
      structureHash: true,
      managedBy: true,
      distanceMeters: true,
      structuredWorkout: true,
      durationSec: true,
      tss: true,
      title: true,
      description: true,
      type: true,
      fuelingStrategy: true,
      startTime: true,
      trainingWeekId: true
    }
  })
  const notedHashes = new Map(stored.map(({ id, structureHash }) => [id, structureHash]))
  const before = stored.map(({ structureHash: _, ...session }) => session)
  if (
    before.some((session) => {
      const change = changes.find((c) => c.workoutId === session.id)!
      return !matchesLoad(change, session)
    })
  ) {
    await claim(proposal, 'EXPIRED', null)
    throw createError(STALE)
  }
  let shortened: ShortenedSession[] = before
  const madeIds = new Set<string>()
  const result = () => ({
    changes: changes.map((change) => ({
      ...change,
      isMade: madeIds.has(change.workoutId)
    })) as unknown as Prisma.InputJsonValue,
    before: shortened as unknown as Prisma.InputJsonValue
  })
  // Saved together with the change itself, so that a later edit never counts as its result.
  const noteResult =
    ({ workoutId }: PlanChange): OnSaved =>
    async (tx, after) => {
      madeIds.add(workoutId)
      if (after) {
        shortened = shortened.map((session) =>
          session.id === workoutId ? { ...session, after } : session
        )
      }
      await tx.planProposal.update({ where: { id: proposal.id }, data: result() })
    }

  await claim(proposal, 'ACCEPTED', null, result())
  try {
    await runChanges(
      userId,
      changes,
      (change) =>
        applyChange(userId, change, noteResult(change), notedHashes.get(change.workoutId)),
      // Not over what the athlete has changed in the meantime.
      async (change) => {
        const workouts = await findWorkouts(userId, [change])
        if (undoableChanges([change], workouts, shortened).length) {
          await undoChange(userId, change, shortened)
        }
      }
    )
  } catch (error) {
    await claim(
      { ...proposal, status: 'ACCEPTED' },
      error instanceof OutdatedProposal ? 'EXPIRED' : 'OPEN',
      null
    )
    throw error instanceof OutdatedProposal ? createError(STALE) : error
  }
  await prisma.planProposal.update({
    where: { id: proposal.id },
    data: { ...result(), answeredAt: new Date() }
  })
}

/**
 * What an answer that stopped midway may have left out for the sessions it had already changed:
 * their plan was saved, but not yet sent to Intervals.icu or used for the nutrition targets.
 */
async function finishInterrupted(userId: string, changes: PlanChange[], toPublish = changes) {
  // Publishing below only refreshes the day that a moved session is on now
  const dates = changes.flatMap((change) => {
    if (change.action === 'SKIP') return [new Date(change.date)]
    return change.action === 'MOVE' ? [new Date(change.date), new Date(change.to)] : []
  })
  if (dates.length) await refreshStoredFuelingPlans(userId, dates, 'PlanProposal')
  for (const { action, workoutId } of toPublish) {
    if (action === 'SKIP') continue
    await updatePlannedWorkoutForUser(userId, workoutId, {}, KEEP_LOCAL).catch((error) =>
      console.error('[PlanProposal] Could not publish a session again:', error)
    )
  }
}

/** The same for an undo, which also puts skipped sessions back on the calendar. */
async function finishInterruptedUndo(userId: string, changes: PlanChange[]) {
  const skipped = changes.filter(({ action }) => action === 'SKIP')
  await resumeHeldPublications(
    userId,
    skipped.map(({ workoutId }) => workoutId)
  )
  await finishInterrupted(userId, changes)
}

/**
 * Finishes an acceptance that stopped midway, for the changes that it had made. Those can still be
 * undone, for as long as without the stop. Returns the proposal as it is afterwards. An older one
 * is left alone: its days are over.
 */
async function finishStoppedAcceptance(userId: string, proposal: PlanProposal) {
  const { id, status, answeredAt, updatedAt: stoppedAt } = proposal
  if (status !== 'ACCEPTED' || answeredAt) return proposal
  if (stoppedAt.getTime() > Date.now() - ACCEPT_LIMIT_MS) return proposal
  if (stoppedAt < plusDays(new Date(), -NEXT_DAYS)) return proposal
  try {
    const all = madeChangesOf(proposal)
    await claim(proposal, 'ACCEPTED', null)
    const workouts = await findWorkouts(userId, all)
    const isPublished = ({ workoutId }: PlanChange) =>
      workouts.find(({ id }) => id === workoutId)?.syncStatus === 'SYNCED'
    await finishInterrupted(
      userId,
      // Any day: only what is still as it was before has not been changed.
      all.filter((change) => !stillFits([change], workouts, '')),
      // Publishing again could overwrite a newer version on Intervals.icu. A later edit of the
      // session has published itself.
      undoableChanges(all, workouts, shortenedOf(proposal)).filter((c) => !isPublished(c))
    )
    await prisma.planProposal.updateMany({
      where: { id, status: 'ACCEPTED', answeredAt: null },
      data: { answeredAt: stoppedAt }
    })
    return { ...proposal, answeredAt: stoppedAt }
  } catch (error) {
    // Another request may be at it. Else a later one tries again.
    console.error('[PlanProposal] Could not finish an acceptance:', error)
    return proposal
  }
}

/**
 * Finishes an undo that stopped midway with nothing left that the athlete could take back, also
 * because its day is over. Otherwise Undo stays on offer and does this. Returns whether it did.
 */
async function finishStoppedUndo(userId: string, proposal: PlanProposal) {
  if (proposal.status !== 'UNDOING') return false
  if (proposal.updatedAt.getTime() > Date.now() - UNDO_LIMIT_MS) return false
  const all = madeChangesOf(proposal)
  const left = undoableChanges(all, await findWorkouts(userId, all), shortenedOf(proposal))
  if (left.length && canUndo(proposal)) return false
  try {
    await claim(proposal, 'UNDOING', proposal.answeredAt)
    await finishInterruptedUndo(
      userId,
      all.filter((change) => !left.includes(change))
    )
    await claim(proposal, 'UNDONE', proposal.answeredAt)
  } catch (error) {
    // Another request may be at it. Else the next one tries again.
    console.error('[PlanProposal] Could not finish an undo:', error)
  }
  return true
}

async function undoProposal(userId: string, proposal: PlanProposal) {
  const all = madeChangesOf(proposal)
  const shortened = shortenedOf(proposal)
  const changes = undoableChanges(all, await findWorkouts(userId, all), shortened)
  const isInterrupted = proposal.status === 'UNDOING'
  if (!canUndo(proposal) || (!changes.length && !isInterrupted)) throw createError(STALE)
  await claim(proposal, 'UNDOING', proposal.answeredAt)
  const undoing = { ...proposal, status: 'UNDOING' }
  try {
    await runChanges(
      userId,
      changes,
      async (change) => {
        await undoChange(userId, change, shortened)
        await prisma.planProposal.updateMany({
          where: { id: proposal.id, status: 'UNDOING' },
          data: { updatedAt: new Date() }
        })
      },
      async (change) => {
        const workouts = await findWorkouts(userId, [change])
        // Any day: a session can go back onto one that is over.
        if (stillFits([change], workouts, '')) await applyChange(userId, change)
      }
    )
  } catch (error) {
    // What an earlier try has taken back stays so, and the rest can still follow.
    await claim(undoing, 'ACCEPTED', isInterrupted ? new Date() : proposal.answeredAt)
    throw error instanceof OutdatedProposal ? createError(STALE) : error
  }
  if (isInterrupted) {
    await finishInterruptedUndo(
      userId,
      all.filter((change) => !changes.includes(change))
    )
  }
  await claim(undoing, 'UNDONE')
}

export async function answerPlanProposal(
  userId: string,
  timezone: string,
  proposalId: string,
  answer: 'accept' | 'dismiss' | 'undo'
) {
  const proposal = await prisma.planProposal.findFirst({ where: { id: proposalId, userId } })
  if (!proposal) throw createError({ statusCode: 404, message: 'Suggestion not found' })
  if (answer === 'undo') return undoProposal(userId, proposal)
  if (proposal.status !== 'OPEN') throw createError(STALE)
  if (answer === 'dismiss') return claim(proposal, 'DISMISSED')
  return acceptProposal(userId, timezone, proposal)
}
