import { createHash } from 'node:crypto'
import type { PlannedWorkout, Prisma } from '@prisma/client'
import { getEffectiveTss, getStressScore, WORKOUT_LOAD_SELECT } from '../../shared/training-load'
import { calendarNotesBetween, isNoteSince } from './calendar-notes'
import { getTimestampDateKey } from './date'
import { prisma } from './db'
import { isConcerningAnswer, isConcerningNote } from './checkin-concerns'
import { isRaceNear, notEndedEventWhere, parseEventStartTime } from './event-schedule'
import { normalizeIntervalsSportType } from './intervals'
import { isInjured } from './proactive-alerts'
import { OPEN_PLANNED_WORKOUT_WHERE } from './recommendation-guardrails'
import { auditLogRepository } from './repositories/auditLogRepository'
import { getCanonicalWellnessStress } from './wellness'
import { athleteEditedFields } from './wellness-edits'

const DAY_MS = 24 * 60 * 60 * 1000

/** Logged for each recommendation that is started today, whoever starts it. */
export const AUTO_RUN_ACTION = 'AUTO_ANALYZE_READINESS'
/** Marks the runs that the athlete asked for. */
export const MANUAL_SOURCE = 'manual'
/** Marks the runs of the daily email job. */
export const AUDIT_SOURCE = 'daily-recommendation-email'
/** Marks the runs that a sync started. */
export const SYNC_SOURCE = 'ingest-all'
/** Marks the runs that a webhook with new measurements started. */
export const WEBHOOK_SOURCE = 'webhook'
/** Marks the run that replaces advice whose data changed while the athlete waited for it. */
export const FOLLOW_UP_SOURCE = 'manual-follow-up'
/** Runs that count towards the daily limit of renewals. */
const RENEWAL_SOURCES = [SYNC_SOURCE, WEBHOOK_SOURCE, FOLLOW_UP_SOURCE]
/** Statuses of advice that the athlete got. */
export const FINISHED_STATUSES = ['COMPLETED', 'DISMISSED']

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
  comments: true,
  lastSource: true,
  rawJson: true,
  history: true
} as const

/** The part of it that tells of an illness and the like. */
const EVENT_SELECT = { date: true, tags: true, injury: true, comments: true } as const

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
  comments: _comments,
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

/**
 * The part of it that only the night brings. Resting heart rate is none: Withings also sends it from
 * a measurement by day, and Intervals.icu repeats that of the day before.
 */
function measuredInputs(day: Parameters<typeof wellnessInputs>[0]) {
  const { hrv, hrvSdnn, sleepHours, sleepScore, recoveryScore, readiness } = wellnessInputs(day)
  return [hrv, hrvSdnn, sleepHours, sleepScore, recoveryScore, readiness]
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

/** `load` counts the minutes of an activity without a known load. */
type Trained = { minutes: number; load: number }

type Proposal = { new_duration_min?: number | null; new_tss?: number | null }

/**
 * Whether so much training was recorded since that a session proposed before it may be too much. A
 * commute or a warm-up is little next to a long session, but not next to a short one.
 */
const isMoreTraining = (before: Trained, now: Trained, proposed: Proposal) =>
  now.minutes - before.minutes >= 10 &&
  now.load - before.load >=
    Math.min(40, Math.max(15, (proposed.new_tss ?? proposed.new_duration_min ?? 0) / 2))

/** What a recommendation is made from. `inputs` is a hash of all but the plan and the races. */
export type RecommendationInputs = {
  inputs: string
  plan: PlanInputs
  /** Hash of each race of the next two weeks by ID */
  races: Record<string, string>
  /** Hash of illness, injury and the like, which `inputs` covers too. Missing in older runs. */
  health?: string
  /** Hash of what the athlete wrote on the days of an illness and the like. Missing in older runs. */
  eventComments?: string
  /** Hash of the expected time, distance and start of each race in `races`. Missing in older runs. */
  raceForecasts?: Record<string, string>
  /** Today's recorded training. Missing in older runs. */
  trained?: Trained
  /** Hash of each check-in answer and note, which `inputs` covers too. Missing in older runs. */
  checkins?: string[]
  /** Hash of the recovery and sleep measured today, which `inputs` covers too. Missing in older runs. */
  measured?: string
}

/**
 * Tells whether new data arrived since a recommendation was started. A sync writes the same rows
 * again, so neither its counts nor `updatedAt` tell that. Every difference can cost an AI call, so
 * only what changes the advice belongs here. `today` is a stored day. With `forObsoleteOnly`, only what
 * `isObsolete` depends on is read: pages ask for that often. The other values are then incomplete.
 */
async function readInputs(userId: string, today: Date, forObsoleteOnly = false) {
  const date = { gte: new Date(today.getTime() - 7 * DAY_MS) }
  // The advice reads illness, injury and the like further back than everything else.
  const eventsFrom = new Date(today.getTime() - 14 * DAY_MS)
  const [wellness, workouts, planned, races, notes, checkins, user, nutrition, availability, log] =
    await Promise.all([
      prisma.wellness.findMany({
        where: {
          userId,
          date: { gte: eventsFrom },
          ...(forObsoleteOnly && { OR: [{ tags: { not: null } }, { injury: { not: null } }] })
        },
        orderBy: { date: 'asc' },
        select: (forObsoleteOnly ? EVENT_SELECT : WELLNESS_SELECT) as typeof WELLNESS_SELECT
      }),
      prisma.workout.findMany({
        // A day wider than needed: today's local day is cut out below.
        where: {
          userId,
          date: forObsoleteOnly ? { gte: new Date(today.getTime() - DAY_MS) } : date,
          isDuplicate: false
        },
        orderBy: [{ date: 'asc' }, { id: 'asc' }],
        select: {
          date: true,
          type: true,
          durationSec: true,
          rpe: true,
          sessionRpe: true,
          feel: true,
          plannedWorkoutId: true,
          ...WORKOUT_LOAD_SELECT
        }
      }),
      // One that is done or skipped is no longer advised on
      prisma.plannedWorkout.findMany({
        where: {
          userId,
          date: forObsoleteOnly
            ? today
            : { gte: today, lte: new Date(today.getTime() + 14 * DAY_MS) },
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
          priority: true,
          expectedDuration: true,
          distance: true,
          startTime: true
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
      forObsoleteOnly
        ? null
        : prisma.nutrition.findUnique({
            where: { userId_date: { userId, date: today } },
            select: { carbs: true }
          }),
      // Saving a schedule writes new rows, so only what they say counts
      forObsoleteOnly
        ? null
        : prisma.trainingAvailability.findFirst({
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
  /** What was recorded today, apart from the planned sessions with these IDs. */
  const trainedBesides = (plannedIds: string[]) => {
    const recorded = workouts.filter(
      (workout) =>
        getTimestampDateKey(workout.date, timezone) === today.toISOString().slice(0, 10) &&
        !plannedIds.includes(workout.plannedWorkoutId ?? '')
    )
    const minutes = (workout: (typeof workouts)[number]) => (workout.durationSec ?? 0) / 60
    return {
      minutes: Math.round(recorded.reduce((sum, workout) => sum + minutes(workout), 0)),
      load: Math.round(
        recorded.reduce((sum, workout) => sum + (getEffectiveTss(workout) ?? minutes(workout)), 0)
      )
    }
  }
  const journey = log.filter(({ timestamp }) => {
    const day = new Date(getTimestampDateKey(timestamp, timezone))
    return day >= eventsFrom && day <= today
  })
  const athlete = (dayOf: (date: Date) => string) =>
    hash([
      forObsoleteOnly ? [] : recentWellness.map(wellnessInputs),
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
    races: Object.fromEntries(
      races.map(
        ({ id, expectedDuration: _duration, distance: _distance, startTime: _start, ...race }) => [
          id,
          hash(race)
        ]
      )
    ),
    raceForecasts: Object.fromEntries(
      races.map(({ id, expectedDuration, distance, startTime }) => [
        id,
        hash([expectedDuration, distance, parseEventStartTime(startTime ?? '') || null])
      ])
    ),
    trained: trainedBesides([]),
    eventComments: hash(
      wellness
        .filter((day) => day.comments?.trim() && (day.tags || isInjured(day.injury)))
        .map(({ date, comments }) => [date, comments!.trim().replace(/\s+/g, ' ')])
    ),
    health: hash([
      wellness
        .filter((day) => day.tags || isInjured(day.injury))
        .map(({ date, tags, injury }) => ({ date, tags: loggedEvents(tags), injury })),
      notes.filter(isHealthNote),
      journey
    ]),
    checkins: feedback.map((entry) => entry.hash),
    measured: hash(
      wellness
        .filter(isToday)
        .map(measuredInputs)
        .filter((values) => values.some((value) => value != null))
    )
  }
  // As runs from before CW-1353 stored it: two hashes, with the days in UTC.
  const legacy = {
    athlete: athlete((date) => date.toISOString().slice(0, 10)),
    plan: hash([planned, planned.some(isToday) ? carbs : null])
  }
  return {
    current,
    legacy,
    trainedBesides,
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
 * it without new data. Call it before the recommendation is stored. With `id`, that of the
 * recommendation, the run can note later what it really read.
 */
export async function logManualRecommendation(userId: string, today: Date, id?: string) {
  try {
    await auditLogRepository.log({
      id,
      userId,
      action: AUTO_RUN_ACTION,
      resourceType: 'ActivityRecommendation',
      metadata: {
        day: today.toISOString().slice(0, 10),
        source: MANUAL_SOURCE,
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
  eventComments?: string
  raceForecasts?: Record<string, string>
  trained?: Trained
  plan?: PlanInputs
  /** Missing in runs from before CW-1451 */
  races?: Record<string, string>
  health?: string
  checkins?: string[]
  measured?: string
}

/** Whether a session was done no longer or harder than proposed, give or take a quarter. */
function isWithinProposal(
  recordings: (Parameters<typeof getEffectiveTss>[0] & { durationSec: number | null })[],
  { new_duration_min, new_tss }: Proposal
) {
  const minutes = recordings.reduce((sum, { durationSec }) => sum + (durationSec ?? 0), 0) / 60
  const load = recordings.reduce((sum, recording) => sum + (getEffectiveTss(recording) ?? 0), 0)
  const checks = [
    [minutes, new_duration_min],
    [load, new_tss]
  ].filter(([done, proposed]) => done && proposed) as [number, number][]
  return checks.length > 0 && checks.every(([done, proposed]) => done <= proposed * 1.25)
}

/** Whether the session that the advice is about is no longer to be done, and why. */
async function findTargetEnd(userId: string, analysisJson: unknown) {
  const id = (analysisJson as any)?.guardrails?.targetPlannedWorkout?.id
  if (!id) return null
  const target = await prisma.plannedWorkout.findFirst({
    where: { id, userId },
    select: {
      completed: true,
      completionStatus: true,
      completedWorkouts: {
        where: { isDuplicate: false },
        select: { durationSec: true, ...WORKOUT_LOAD_SELECT }
      }
    }
  })
  if (!target) return null
  if (target.completed || target.completedWorkouts.length > 0) {
    const proposed = (analysisJson as any)?.suggested_modifications as Proposal | undefined
    return proposed && isWithinProposal(target.completedWorkouts, proposed)
      ? ('done-as-proposed' as const)
      : ('done' as const)
  }
  return target.completionStatus === 'SKIPPED' ? ('skipped' as const) : null
}

/** Whether a session of today became another one since the advice, or one came. */
function hasOtherSessions(
  run: PlanInputs,
  now: PlanInputs,
  acceptances: RecommendationAcceptance[]
) {
  return Object.entries(now.today).some(([id, after]) => {
    const before = run.today[id]
    if (before ? isSameSession(before, after) : after.type === 'Rest') return false
    return !acceptances.some(
      (accepted) => accepted.plannedWorkoutId === id && isSameSession(accepted.after, after)
    )
  })
}

/** Whether a session that the advice was made for left today without being done. */
async function hasLostSessions(userId: string, today: Date, run: PlanInputs, now: PlanInputs) {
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
 * `isObsolete` tells whether the athlete should no longer see or accept it: advice that was followed
 * stays, and so does rest while there is only more reason for it. A proposed session goes when the
 * athlete has trained since. `isOpenWithNewMeasurements` tells whether recovery or sleep was measured
 * since automatic advice that the athlete neither answered nor asked for, on a day without training.
 */
export async function findTodaysRecommendationRun(userId: string, today: Date) {
  return evaluateLastRun(userId, today)
}

/** `isObsolete` of `findTodaysRecommendationRun`, with fewer reads. */
export async function isTodaysAdviceObsolete(userId: string, today: Date) {
  return (await evaluateLastRun(userId, today, true)).isObsolete
}

async function evaluateLastRun(userId: string, today: Date, forObsoleteOnly = false) {
  const readsInputs = readInputs(userId, today, forObsoleteOnly)
  const readsEntries = prisma.auditLog.findMany({
    where: {
      userId,
      action: AUTO_RUN_ACTION,
      // Wide enough for each timezone. The index covers it, unlike the day in the metadata.
      createdAt: { gte: new Date(today.getTime() - 2 * DAY_MS) },
      metadata: { path: ['day'], equals: today.toISOString().slice(0, 10) }
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, createdAt: true, metadata: true }
  })
  const readsRecommendations = prisma.activityRecommendation.findMany({
    where: { userId, date: today },
    orderBy: { createdAt: 'asc' },
    select: {
      status: true,
      createdAt: true,
      userAccepted: true,
      recommendation: true,
      analysisJson: true
    }
  })
  const [inputs, entries, recommendations] = await Promise.all([
    readsInputs,
    readsEntries,
    readsRecommendations
  ])
  const { current, legacy, concerns, nearRaces, trainedBesides } = inputs
  // Syncs at the same time each log the one job that they started.
  const jobs = new Set<string>()
  const runs = entries.flatMap(({ metadata, ...entry }) => {
    const run = { ...entry, ...(metadata as RunMetadata), id: entry.id }
    const job = run.job ?? run.id
    if (jobs.has(job)) return []
    jobs.add(job)
    return [run]
  })
  // The athlete has seen what they dismissed, so it is a result too.
  const finished = recommendations.filter(({ status }) => FINISHED_STATUSES.includes(status))
  const latestAdvice = finished.at(-1)
  const targetEnd = await findTargetEnd(userId, latestAdvice?.analysisJson)
  const isDone = targetEnd !== null
  const isRest = latestAdvice?.recommendation === 'rest'
  const isFollowed =
    targetEnd === 'skipped'
      ? isRest
      : targetEnd === 'done-as-proposed' ||
        !!latestAdvice?.userAccepted ||
        latestAdvice?.recommendation === 'proceed'
  const run = runs.at(-1)
  if (!run) {
    return {
      current,
      lastRunId: null,
      lastRunAt: null,
      isCurrent: false,
      isMisleading: isDone,
      isObsolete: isDone && !isFollowed,
      isOpenWithNewMeasurements: false,
      syncRenewals: 0
    }
  }

  const isRaceChanged = ({ races = {}, raceForecasts = {} }: RunMetadata) =>
    Object.entries(races).some(([id, race]) => current.races[id] !== race) ||
    Object.entries(raceForecasts).some(([id, race]) => current.raceForecasts![id] !== race)
  const hasNewComments = ({ eventComments }: RunMetadata) =>
    !!eventComments && eventComments !== current.eventComments
  const hasNewRace = Object.keys(current.races).some((id) => !(id in (run.races ?? current.races)))

  const syncRenewals = runs
    .slice(1)
    .filter(({ source }) => RENEWAL_SOURCES.includes(source!)).length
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
    !hasNewComments(run) &&
    finished.some(({ createdAt }) => createdAt >= run.createdAt)
  const finishedAt = Math.max(...finished.map(({ createdAt }) => createdAt.getTime()))
  const finishedRun = runs.filter(({ createdAt }) => createdAt.getTime() <= finishedAt).at(-1)
  const advised = finishedRun ?? run
  const hasNewConcern =
    !!advised.checkins && concerns.some((entry) => !advised.checkins!.includes(entry))
  const hasNewNearRace = !!advised.races && nearRaces.some((id) => !(id in advised.races!))
  const hasOtherData =
    isRaceChanged(advised) ||
    hasNewNearRace ||
    hasNewComments(advised) ||
    (!!advised.health && advised.health !== current.health)
  const comparedPlan = hasUnknownChange ? undefined : advised.plan
  const hasOtherPlan = !!comparedPlan && hasOtherSessions(comparedPlan, current.plan, acceptances)
  const hasLostPlan =
    !!comparedPlan && (await hasLostSessions(userId, today, comparedPlan, current.plan))
  const isMisleading = isDone || hasOtherData || hasNewConcern || hasOtherPlan || hasLostPlan
  const proposed = (latestAdvice?.analysisJson as any)?.suggested_modifications as
    Proposal | undefined
  const proposesSession = !isRest && !isDone && !latestAdvice?.userAccepted && !!proposed
  const isObsolete =
    (isDone && !isFollowed) ||
    hasOtherData ||
    hasOtherPlan ||
    // Whoever skips or moves the session on the advice to rest has followed it.
    (!isRest && (hasNewConcern || hasLostPlan)) ||
    (proposesSession &&
      !!advised.trained &&
      isMoreTraining(
        advised.trained,
        trainedBesides(Object.keys(advised.plan?.today ?? {})),
        proposed
      ))
  const isOpenWithNewMeasurements =
    !!run.measured &&
    run.measured !== current.measured &&
    ![MANUAL_SOURCE, FOLLOW_UP_SOURCE].includes(run.source!) &&
    latestAdvice?.status === 'COMPLETED' &&
    // After a failed run, the advice can be an older one that the athlete asked for.
    latestAdvice.createdAt >= run.createdAt &&
    !latestAdvice.userAccepted &&
    !isDone &&
    current.trained!.minutes === 0
  return {
    current,
    lastRunId: run.id,
    lastRunAt: run.createdAt,
    isCurrent,
    isMisleading,
    isObsolete,
    isOpenWithNewMeasurements,
    syncRenewals
  }
}
