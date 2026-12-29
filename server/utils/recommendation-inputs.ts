import { createHash } from 'node:crypto'
import type { PlannedWorkout, Prisma } from '@prisma/client'
import { getStressScore, WORKOUT_LOAD_SELECT } from '../../shared/training-load'
import { calendarNotesBetween, isNoteSince } from './calendar-notes'
import { getTimestampDateKey } from './date'
import { prisma } from './db'
import { isConcerningAnswer, isConcerningNote } from './checkin-concerns'
import { isRaceNear, notEndedEventWhere } from './event-schedule'
import { normalizeIntervalsSportType } from './intervals'
import { isInjured } from './proactive-alerts'
import { OPEN_PLANNED_WORKOUT_WHERE } from './recommendation-guardrails'
import { auditLogRepository } from './repositories/auditLogRepository'
import { getCanonicalWellnessStress } from './wellness'
import { athleteEditedFields } from './wellness-edits'

const DAY_MS = 24 * 60 * 60 * 1000

/** Logged for each recommendation that is started today, whoever starts it. */
export const AUTO_RUN_ACTION = 'AUTO_ANALYZE_READINESS'
/** Marks the runs of the daily email job. */
export const AUDIT_SOURCE = 'daily-recommendation-email'
/** Marks the runs that a sync started. */
export const SYNC_SOURCE = 'ingest-all'

/** Rounds to whole steps, so that a small change of a value is not new data. */
const inSteps = (value: number | null, step: number) =>
  value === null ? null : Math.round(value / step)

const WELLNESS_SELECT = {
  date: true,
  hrv: true,
  hrvSdnn: true,
  restingHr: true,
  sleepSecs: true,
  sleepHours: true,
  sleepScore: true,
  recoveryScore: true,
  readiness: true,
  stress: true,
  fatigue: true,
  soreness: true,
  mood: true,
  motivation: true,
  hydration: true,
  injury: true,
  tags: true,
  lastSource: true,
  rawJson: true,
  history: true
} as const

/** The events logged on a day, in one order and spelling. */
const loggedEvents = (tags: string | null) =>
  (tags ?? '')
    .split(',')
    .map((tag) => tag.trim().toLowerCase())
    .filter(Boolean)
    .sort()

/** Plain notes also hold errands, so only their words tell whether one is about health. */
const isHealthNote = ({ category, title, description }: Record<string, unknown>) =>
  category === 'SICK' ||
  category === 'INJURED' ||
  /\b(sick(ness)?|ill(ness)?|injur(y|ies|ed)|flu|fever|migraine|covid)\b/i.test(
    `${title} ${description ?? ''}`
  )

/** What the advice reads of a day, without what a device keeps counting until the evening. */
function wellnessInputs({
  rawJson,
  history,
  lastSource,
  sleepSecs,
  sleepHours,
  tags,
  ...day
}: Prisma.WellnessGetPayload<{ select: typeof WELLNESS_SELECT }>) {
  // Garmin's scores follow what the day used up so far. The raw data can be that of another source.
  const isWrittenBy = (source: string) =>
    ((history ?? []) as any[]).some((entry) => entry?.source === source)
  // The one who wrote a score last owns it: what the athlete or another source set does count.
  const isFromGarmin = (field: 'recoveryScore' | 'readiness') => {
    const write = ((history ?? []) as any[]).findLast(
      (entry) => entry?.changes === 'created' || entry?.changes?.[field]
    )
    return write ? write.source === 'garmin' : isWrittenBy('garmin')
  }
  // Not simply the last source: a scale that adds a weight would hide what Intervals.icu reported.
  const stressSource = athleteEditedFields(history).has('stress')
    ? 'manual'
    : isWrittenBy('intervals')
      ? 'intervals'
      : lastSource
  // Left out without any, so that the hashes of earlier runs still match.
  const events = loggedEvents(tags)
  return {
    ...day,
    ...(events.length > 0 && { tags: events }),
    hrv: inSteps(day.hrv, 1),
    hrvSdnn: inSteps(day.hrvSdnn, 1),
    restingHr: inSteps(day.restingHr, 2),
    sleepHours: inSteps(sleepHours ?? (sleepSecs === null ? null : sleepSecs / 3600), 0.25),
    recoveryScore: isFromGarmin('recoveryScore') ? null : inSteps(day.recoveryScore, 5),
    readiness: isFromGarmin('readiness') ? null : inSteps(day.readiness, 5),
    stress: getCanonicalWellnessStress({ stress: day.stress, lastSource: stressSource, rawJson })
  }
}

/** About one meal before a workout: a snack alone rarely reaches the next step. */
const CARBS_STEP = 60

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** A session planned for today, as far as the advice reads it. */
export function plannedSession(
  workout: Pick<PlannedWorkout, 'title' | 'type' | 'durationSec' | 'tss'>
) {
  const { title, type, durationSec, tss } = workout
  return { title, type, durationSec, tss }
}
export type PlannedSession = ReturnType<typeof plannedSession>

/**
 * Stored in `analysisJson` of accepted advice: the session it changed, before and after. Without
 * `before` it added the session.
 */
export type RecommendationAcceptance = {
  plannedWorkoutId: string
  before: PlannedSession | null
  after: PlannedSession
}

/** Unknown values are filled in later, by the generated steps or by Intervals.icu. */
const isNear = (a: number | null, b: number | null, share: number, atLeast: number) =>
  !a || !b || Math.abs(a - b) <= Math.max(atLeast, share * Math.max(a, b))

/**
 * Whether an accepted session is still the same one. Generated steps change its length and load a
 * little, and Intervals.icu returns it with another start time, description and name of the sport.
 */
function isSameSession(a: PlannedSession, b: PlannedSession) {
  const title = (session: PlannedSession) => session.title.trim().replace(/\s+/g, ' ').toLowerCase()
  return (
    title(a) === title(b) &&
    normalizeIntervalsSportType(a.type) === normalizeIntervalsSportType(b.type) &&
    isNear(a.durationSec, b.durationSec, 0.3, 10 * 60) &&
    isNear(a.tss, b.tss, 0.5, 20)
  )
}

type PlanInputs = {
  /** The sessions of today by ID; `hash` also covers what `isSameSession` ignores. */
  today: Record<string, PlannedSession & { hash: string }>
  /** Hash of the days after today. */
  later: string
  /** In steps, or null for an athlete who does not track nutrition. */
  carbs: number | null
  /** Hash of when the athlete can train today. Missing in runs from before CW-1455. */
  availability?: string
}

/** What a recommendation is made from. `inputs` is a hash of all but the plan and the races. */
export type RecommendationInputs = {
  inputs: string
  plan: PlanInputs
  /** Hash of each race of the next two weeks by ID */
  races: Record<string, string>
  /** Hash of illness, injury and the like, which `inputs` covers too. Missing in older runs. */
  health?: string
  /** Hash of each check-in answer and note, which `inputs` covers too. Missing in older runs. */
  checkins?: string[]
}

/**
 * Tells whether new data arrived since a recommendation was started. A sync writes the same rows
 * again, so neither its counts nor `updatedAt` tell that. Every difference can cost an AI call, so
 * only what changes the advice belongs here. `today` is a stored day.
 */
async function readInputs(userId: string, today: Date) {
  const date = { gte: new Date(today.getTime() - 7 * DAY_MS) }
  // The advice reads illness, injury and the like further back than everything else.
  const eventsFrom = new Date(today.getTime() - 14 * DAY_MS)
  const [wellness, workouts, planned, races, notes, checkins, user, nutrition, availability, log] =
    await Promise.all([
      prisma.wellness.findMany({
        where: { userId, date: { gte: eventsFrom } },
        orderBy: { date: 'asc' },
        select: WELLNESS_SELECT
      }),
      prisma.workout.findMany({
        where: { userId, date, isDuplicate: false },
        orderBy: [{ date: 'asc' }, { id: 'asc' }],
        select: {
          date: true,
          type: true,
          durationSec: true,
          rpe: true,
          sessionRpe: true,
          feel: true,
          ...WORKOUT_LOAD_SELECT
        }
      }),
      // One that is done or skipped is no longer advised on
      prisma.plannedWorkout.findMany({
        where: {
          userId,
          date: { gte: today, lte: new Date(today.getTime() + 14 * DAY_MS) },
          ...OPEN_PLANNED_WORKOUT_WHERE
        },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          date: true,
          startTime: true,
          title: true,
          description: true,
          type: true,
          durationSec: true,
          tss: true,
          workIntensity: true
        }
      }),
      // The same ones as in the recommendation
      prisma.event.findMany({
        where: {
          userId,
          ...notEndedEventWhere(today),
          date: { lte: new Date(today.getTime() + 14 * DAY_MS) }
        },
        select: {
          id: true,
          title: true,
          date: true,
          endDate: true,
          type: true,
          subType: true,
          priority: true
        }
      }),
      // Illness, injury and holidays, the same ones as in the recommendation
      prisma.calendarNote
        .findMany({
          where: { userId, ...calendarNotesBetween(eventsFrom, today) },
          orderBy: { id: 'asc' },
          select: {
            id: true,
            title: true,
            description: true,
            category: true,
            startDate: true,
            endDate: true,
            source: true,
            rawJson: true
          }
        })
        .then((notes) =>
          notes
            .filter((note) => isNoteSince(note, eventsFrom))
            // Not part of the hash, so that it matches the ones of earlier runs.
            .map(({ source, rawJson, ...note }) => note)
        ),
      // Questions are generated; only what the athlete answered is new
      prisma.dailyCheckin
        .findMany({
          where: { userId, date },
          orderBy: { date: 'asc' },
          select: { date: true, questions: true, userNotes: true }
        })
        .then((checkins) =>
          checkins
            .map(({ questions, ...checkin }) => ({
              ...checkin,
              answers: ((questions ?? []) as any[]).filter((question) => question?.answer)
            }))
            .filter(({ answers, userNotes }) => answers.length > 0 || userNotes)
        ),
      prisma.user.findUnique({
        where: { id: userId },
        select: { nutritionTrackingEnabled: true, timezone: true }
      }),
      prisma.nutrition.findUnique({
        where: { userId_date: { userId, date: today } },
        select: { carbs: true }
      }),
      // Saving a schedule writes new rows, so only what they say counts
      prisma.trainingAvailability.findFirst({
        where: { userId, dayOfWeek: today.getUTCDay() },
        select: {
          morning: true,
          afternoon: true,
          evening: true,
          indoorOnly: true,
          outdoorOnly: true,
          gymAccess: true,
          bikeAccess: true,
          slots: true,
          notes: true
        }
      }),
      prisma.athleteJourneyEvent.findMany({
        // A day wider than needed: the athlete's local days are cut out below.
        where: { userId, timestamp: { gte: new Date(eventsFrom.getTime() - DAY_MS) } },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          timestamp: true,
          eventType: true,
          category: true,
          severity: true,
          description: true
        }
      })
    ])

  const timezone = user?.timezone || 'UTC'
  const recentWellness = wellness.filter((day) => day.date >= date.gte)
  const olderEvents = wellness
    .filter((day) => day.date < date.gte && (day.tags || isInjured(day.injury)))
    .map(({ date, tags, injury }) => ({ date, tags, injury }))
  const journey = log.filter(({ timestamp }) => {
    const day = new Date(getTimestampDateKey(timestamp, timezone))
    return day >= eventsFrom && day <= today
  })
  const athlete = (dayOf: (date: Date) => string) =>
    hash([
      recentWellness.map(wellnessInputs),
      workouts.map(({ date, type, durationSec, rpe, sessionRpe, feel, ...load }) => ({
        day: dayOf(date),
        type,
        minutes: inSteps(durationSec, 60),
        rpe,
        sessionRpe,
        feel,
        load: inSteps(getStressScore(load), 5)
      })),
      notes,
      checkins,
      // Left out without any, so that the hashes of earlier runs still match.
      ...(journey.length > 0 ? [journey] : []),
      ...(olderEvents.length > 0 ? [{ olderEvents }] : [])
    ])
  const isToday = (workout: { date: Date }) => workout.date.getTime() === today.getTime()
  const tracksNutrition = user?.nutritionTrackingEnabled !== false
  const carbs = tracksNutrition ? Math.floor((nutrition?.carbs ?? 0) / CARBS_STEP) : null

  const feedback = checkins.flatMap(({ date, answers, userNotes }) => [
    ...answers.map(({ text, answer }) => ({
      hash: hash([date, text, answer]),
      isConcerning: isConcerningAnswer(String(text), String(answer))
    })),
    ...(userNotes
      ? [{ hash: hash([date, userNotes]), isConcerning: isConcerningNote(userNotes) }]
      : [])
  ])

  const current: RecommendationInputs = {
    // The same days as in the recommendation
    inputs: athlete((date) => getTimestampDateKey(date, timezone)),
    plan: {
      today: Object.fromEntries(
        planned
          .filter(isToday)
          .map((workout) => [workout.id, { ...plannedSession(workout), hash: hash(workout) }])
      ),
      later: hash(planned.filter((workout) => !isToday(workout))),
      carbs,
      // Each slot gets a random id when it is added
      availability: hash(
        availability && {
          ...availability,
          slots:
            Array.isArray(availability.slots) &&
            availability.slots.map((slot) => ({ ...(slot as object), id: undefined }))
        }
      )
    },
    races: Object.fromEntries(races.map(({ id, ...race }) => [id, hash(race)])),
    health: hash([
      wellness
        .filter((day) => day.tags || isInjured(day.injury))
        .map(({ date, tags, injury }) => ({ date, tags: loggedEvents(tags), injury })),
      notes.filter(isHealthNote),
      journey
    ]),
    checkins: feedback.map((entry) => entry.hash)
  }
  // As runs from before CW-1353 stored it: two hashes, with the days in UTC.
  const legacy = {
    athlete: athlete((date) => date.toISOString().slice(0, 10)),
    plan: hash([planned, planned.some(isToday) ? carbs : null])
  }
  return {
    current,
    legacy,
    concerns: feedback.filter((entry) => entry.isConcerning).map((entry) => entry.hash),
    nearRaces: races.filter((race) => isRaceNear(race, today)).map(({ id }) => id)
  }
}

export async function recommendationInputs(
  userId: string,
  today: Date
): Promise<RecommendationInputs> {
  return (await readInputs(userId, today)).current
}

/** Whether the plan is the one of the run, apart from what accepting the advice changed. */
function hasSamePlan(run: PlanInputs, now: PlanInputs, acceptances: RecommendationAcceptance[]) {
  if (run.later !== now.later) return false
  if (run.availability && run.availability !== now.availability) return false
  const sessions = Object.keys(now.today)
  // Meals are only advised for a workout that is still to come.
  if (sessions.length > 0 && run.carbs !== now.carbs) return false
  return [...new Set([...Object.keys(run.today), ...sessions])].every((id) => {
    const [before, after] = [run.today[id], now.today[id]]
    if (before?.hash === after?.hash) return true
    const accepted = acceptances.filter(({ plannedWorkoutId }) => plannedWorkoutId === id)
    if (!after || accepted.length === 0) return false
    // A sync can bring the old session back until the accepted one is published.
    return [
      before,
      ...accepted.flatMap((acceptance) => [acceptance.before, acceptance.after])
    ].some((session) => session && isSameSession(session, after))
  })
}

/**
 * Notes what a recommendation that the athlete asks for is made from, so that a sync does not replace
 * it without new data. Call it before the recommendation is stored.
 */
export async function logManualRecommendation(userId: string, today: Date) {
  try {
    await auditLogRepository.log({
      userId,
      action: AUTO_RUN_ACTION,
      resourceType: 'ActivityRecommendation',
      metadata: {
        day: today.toISOString().slice(0, 10),
        source: 'manual',
        ...(await recommendationInputs(userId, today))
      }
    })
  } catch (error) {
    console.error('Failed to log the inputs of a recommendation:', error)
  }
}

type RunMetadata = {
  source?: string
  job?: string
  inputs?: string
  plan?: PlanInputs
  /** Missing in runs from before CW-1451 */
  races?: Record<string, string>
  health?: string
  checkins?: string[]
}

/** Whether the session that the advice is about is no longer to be done. */
async function isTargetClosed(userId: string, analysisJson: unknown) {
  const id = (analysisJson as any)?.guardrails?.targetPlannedWorkout?.id
  if (!id) return false
  const closed = await prisma.plannedWorkout.count({
    where: {
      id,
      userId,
      OR: [
        { completed: true },
        { completionStatus: 'SKIPPED' },
        { completedWorkouts: { some: { isDuplicate: false } } }
      ]
    }
  })
  return closed > 0
}

/** Whether a session that the advice was made for left today or became another one, or one came. */
async function hasOtherSessions(
  userId: string,
  today: Date,
  run: PlanInputs,
  now: PlanInputs,
  acceptances: RecommendationAcceptance[]
) {
  const isOther = Object.entries(now.today).some(([id, after]) => {
    const before = run.today[id]
    if (before ? isSameSession(before, after) : after.type === 'Rest') return false
    return !acceptances.some(
      (accepted) => accepted.plannedWorkoutId === id && isSameSession(accepted.after, after)
    )
  })
  if (isOther) return true
  const missing = Object.keys(run.today).filter((id) => !now.today[id])
  if (missing.length === 0) return false
  // One that is done was still advised on rightly.
  const done = await prisma.plannedWorkout.count({
    where: { userId, id: { in: missing }, date: today, completionStatus: { not: 'SKIPPED' } }
  })
  return done < missing.length
}

/**
 * The last recommendation that was started today, whether it was made from the data that is still the
 * latest, and how often a sync renewed the first one. `isMisleading` tells whether the last finished
 * advice should no longer be sent, also when a newer run has not finished: a race or a session that it
 * was made for is gone or changed, a session was added, its session is done, a race within its taper was added, an illness or
 * injury was entered or removed, or the athlete told of one or of fatigue in a check-in since.
 */
export async function findTodaysRecommendationRun(userId: string, today: Date) {
  const { current, legacy, concerns, nearRaces } = await readInputs(userId, today)
  const entries = await prisma.auditLog.findMany({
    where: {
      userId,
      action: AUTO_RUN_ACTION,
      metadata: { path: ['day'], equals: today.toISOString().slice(0, 10) }
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, createdAt: true, metadata: true }
  })
  // Syncs at the same time each log the one job that they started.
  const jobs = new Set<string>()
  const runs = entries.flatMap(({ metadata, ...entry }) => {
    const run = { ...entry, ...(metadata as RunMetadata), id: entry.id }
    const job = run.job ?? run.id
    if (jobs.has(job)) return []
    jobs.add(job)
    return [run]
  })
  const recommendations = await prisma.activityRecommendation.findMany({
    where: { userId, date: today },
    orderBy: { createdAt: 'asc' },
    select: { status: true, createdAt: true, userAccepted: true, analysisJson: true }
  })
  const latestAdvice = recommendations.filter(({ status }) => status === 'COMPLETED').at(-1)
  const isDone = await isTargetClosed(userId, latestAdvice?.analysisJson)
  const run = runs.at(-1)
  if (!run) {
    return {
      current,
      lastRunId: null,
      lastRunAt: null,
      isCurrent: false,
      isMisleading: isDone,
      syncRenewals: 0
    }
  }

  const isRaceChanged = ({ races = current.races }: RunMetadata) =>
    Object.entries(races).some(([id, race]) => current.races[id] !== race)
  const hasNewRace = Object.keys(current.races).some((id) => !(id in (run.races ?? current.races)))

  const syncRenewals = runs.slice(1).filter(({ source }) => source === SYNC_SOURCE).length
  const acceptances = recommendations.flatMap(({ analysisJson }) => {
    const { acceptance } = (analysisJson ?? {}) as { acceptance?: RecommendationAcceptance }
    return acceptance ? [acceptance] : []
  })
  // Advice accepted before CW-1353 does not tell what it changed, so its day has no plan changes.
  const hasUnknownChange = recommendations.some(
    ({ userAccepted, analysisJson }) => userAccepted && !(analysisJson as any)?.acceptance
  )
  const [legacyAthlete, legacyPlan] = run.inputs?.split(':') ?? []
  const hasSameData = run.plan
    ? run.inputs === current.inputs &&
      (hasUnknownChange || hasSamePlan(run.plan, current.plan, acceptances))
    : legacyAthlete === legacy.athlete &&
      (hasUnknownChange || acceptances.length > 0 || legacyPlan === legacy.plan)
  // Without a result the run failed or was lost, so a sync makes up for it.
  const isCurrent =
    hasSameData &&
    !isRaceChanged(run) &&
    !hasNewRace &&
    recommendations.some(
      ({ status, createdAt }) => status === 'COMPLETED' && createdAt >= run.createdAt
    )
  const finishedAt = Math.max(
    ...recommendations
      .filter(({ status }) => status === 'COMPLETED')
      .map(({ createdAt }) => createdAt.getTime())
  )
  const finishedRun = runs.filter(({ createdAt }) => createdAt.getTime() <= finishedAt).at(-1)
  const advised = finishedRun ?? run
  const hasNewConcern =
    !!advised.checkins && concerns.some((entry) => !advised.checkins!.includes(entry))
  const hasNewNearRace = !!advised.races && nearRaces.some((id) => !(id in advised.races!))
  const isMisleading =
    isDone ||
    isRaceChanged(advised) ||
    hasNewNearRace ||
    hasNewConcern ||
    (!!advised.health && advised.health !== current.health) ||
    (!!advised.plan &&
      !hasUnknownChange &&
      (await hasOtherSessions(userId, today, advised.plan, current.plan, acceptances)))
  return {
    current,
    lastRunId: run.id,
    lastRunAt: run.createdAt,
    isCurrent,
    isMisleading,
    syncRenewals
  }
}
