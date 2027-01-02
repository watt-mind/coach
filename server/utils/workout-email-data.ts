import type { Prisma } from '@prisma/client'
import {
  getEffectiveTss,
  getStressScoreUnit,
  WORKOUT_LOAD_SELECT,
  type WorkoutLoad
} from '../../shared/training-load'
import { measuredPower } from '../../shared/power-gaps'
import { sampleCoverageSeconds } from '../../shared/sample-clock'
import { sportFamily } from '../../shared/sport-family'
import { prisma } from './db'
import { daysUntilStoredDay, getUserLocalDate } from './date'
import { decouplingWarmupMinutes } from './interval-detection'
import { NOT_TEMPLATE_WHERE, PLANNED_SESSION_WHERE } from './planned-sessions'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { workoutStreamRepository } from './repositories/workoutStreamRepository'
import { resolveWorkoutZones } from './training-metrics'
import { getCurrentFitnessSummary } from './training-stress'
import { resolveIntervalRefs } from './workout-analysis-facts'
import type {
  WorkoutEmailEffort,
  WorkoutEmailInput,
  WorkoutEmailSession
} from './workout-email-report'
import { findShownFtp } from './workout-ftp'
import { resolveWorkoutIntervals, withStreamAverages } from './workout-intervals'

const DAY_MS = 24 * 60 * 60 * 1000
const HISTORY_DAYS = 84
const NEW_ATHLETE_DAYS = 21
/** A day less than a week, so that the name of a weekday is clear. */
const NEXT_SESSION_DAYS = 6
const EVENT_DAYS = 120

const SESSION_SELECT = {
  date: true,
  type: true,
  durationSec: true,
  distanceMeters: true,
  elevationGain: true,
  averageWatts: true,
  normalizedPower: true,
  averageHr: true,
  ...WORKOUT_LOAD_SELECT
} satisfies Prisma.WorkoutSelect

/** What `loadWorkoutEmailInput` reads of the workout that the email is about. */
export const EMAIL_WORKOUT_SELECT = {
  ...SESSION_SELECT,
  id: true,
  userId: true,
  isDuplicate: true,
  title: true,
  ftp: true,
  maxHr: true,
  rawJson: true,
  plannedWorkoutId: true,
  plannedWorkout: {
    select: {
      id: true,
      title: true,
      type: true,
      durationSec: true,
      tss: true,
      structuredWorkout: true
    }
  }
} satisfies Prisma.WorkoutSelect

export const EMAIL_ATHLETE_SELECT = {
  id: true,
  name: true,
  timezone: true,
  distanceUnits: true,
  uiLanguage: true,
  ftp: true,
  lthr: true,
  maxHr: true,
  hrZones: true,
  powerZones: true,
  personalBestsBackfilledAt: true
} satisfies Prisma.UserSelect

export type EmailWorkout = Prisma.WorkoutGetPayload<{ select: typeof EMAIL_WORKOUT_SELECT }>
export type EmailAthlete = Prisma.UserGetPayload<{ select: typeof EMAIL_ATHLETE_SELECT }>

function toSession(
  workout: Prisma.WorkoutGetPayload<{ select: typeof SESSION_SELECT }>
): WorkoutEmailSession {
  return {
    date: workout.date,
    type: workout.type,
    durationSec: workout.durationSec,
    distanceMeters: workout.distanceMeters,
    elevationGain: workout.elevationGain,
    averageWatts: workout.averageWatts,
    normalizedPower: workout.normalizedPower,
    averageHr: workout.averageHr,
    load: getEffectiveTss(workout as WorkoutLoad),
    isTrimp: getStressScoreUnit(workout as WorkoutLoad) === 'TRIMP'
  }
}

/** The next session in the calendar that is still to be done. */
async function findNextSession(
  { id, userId, date, type, plannedWorkoutId }: EmailWorkout,
  timezone: string,
  language: string
): Promise<WorkoutEmailInput['next']> {
  // The email can go out the day after a late workout
  const today = getUserLocalDate(timezone)
  const workoutDay = getUserLocalDate(timezone, date)
  const sessions = await prisma.plannedWorkout.findMany({
    where: {
      userId,
      date: { gte: today, lte: new Date(today.getTime() + NEXT_SESSION_DAYS * DAY_MS) },
      completionStatus: 'PENDING',
      completedWorkouts: { none: { id } },
      ...(plannedWorkoutId && { id: { not: plannedWorkoutId } }),
      AND: [
        NOT_TEMPLATE_WHERE,
        PLANNED_SESSION_WHERE,
        { OR: [{ completed: null }, { completed: false }] }
      ]
    },
    orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
    take: 5,
    select: { title: true, date: true, type: true, durationSec: true, tss: true }
  })
  // Without a link to the plan, a session of today in the same sport may be the one just done
  const next = sessions.find(
    (session) =>
      plannedWorkoutId ||
      session.date.getTime() > workoutDay.getTime() ||
      sportFamily(session.type) !== sportFamily(type)
  )
  if (!next) return null
  return {
    title: next.title,
    inDays: Math.round((next.date.getTime() - today.getTime()) / DAY_MS),
    daysAfter: Math.round((next.date.getTime() - workoutDay.getTime()) / DAY_MS),
    weekday: new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' }).format(
      next.date
    ),
    durationSec: next.durationSec,
    load: next.tss
  }
}

/** The most important race ahead, and the first one of these. */
async function findNextEvent(
  userId: string,
  timezone: string
): Promise<WorkoutEmailInput['event']> {
  const now = Date.now()
  const events = await prisma.event.findMany({
    where: {
      userId,
      date: { gte: new Date(now - DAY_MS), lte: new Date(now + EVENT_DAYS * DAY_MS) }
    },
    orderBy: { date: 'asc' },
    select: { title: true, date: true, priority: true }
  })
  const ahead = events
    .map((event) => ({ ...event, inDays: daysUntilStoredDay(event.date, timezone) }))
    .filter(({ inDays }) => inDays > 0)
  const event = ahead.find(({ priority }) => priority === 'A') ?? ahead[0]
  return event ? { title: event.title, inDays: event.inDays } : null
}

function findEfforts(workout: object, streams: any, refs: any): WorkoutEmailEffort[] {
  if (!streams?.time?.length) return []
  const { intervals } = resolveWorkoutIntervals({ ...workout, streams }, refs)
  const work = intervals.filter((interval) => interval.type === 'WORK')
  // Time without a reading of the power meter is no time at zero watts
  const watts = measuredPower(streams).map((value) => value ?? NaN)
  return withStreamAverages(work, { ...streams, watts }, sampleCoverageSeconds(streams.time)).map(
    (interval) => ({
      seconds: interval.moving_duration ?? interval.duration,
      watts: interval.avg_power,
      speed: interval.avg_pace,
      heartRate: interval.avg_heartrate
    })
  )
}

/** Reads everything that the email after a workout is made from. */
export async function loadWorkoutEmailInput(
  workout: EmailWorkout,
  user: EmailAthlete
): Promise<WorkoutEmailInput> {
  const { userId, date } = workout
  const timezone = user.timezone || 'UTC'
  const language = user.uiLanguage || 'en'
  const isToday =
    getUserLocalDate(timezone, date).getTime() === getUserLocalDate(timezone).getTime()

  const [streamMap, profile, defaultProfile, history, records, next, event, loads] =
    await Promise.all([
      workoutStreamRepository.findManyByWorkoutIds([workout.id], {
        fields: ['distance', 'cadence', 'extrasMeta']
      }),
      sportSettingsRepository.getForActivityType(userId, workout.type || ''),
      sportSettingsRepository.getDefault(userId),
      prisma.workout.findMany({
        where: {
          userId,
          isDuplicate: false,
          id: { not: workout.id },
          date: { gte: new Date(date.getTime() - HISTORY_DAYS * DAY_MS), lte: date }
        },
        select: SESSION_SELECT
      }),
      // Until the history was looked through, anything can look like a record
      user.personalBestsBackfilledAt
        ? prisma.personalBest.findMany({
            where: { userId, workoutId: workout.id },
            select: { type: true, value: true }
          })
        : [],
      findNextSession(workout, timezone, language),
      findNextEvent(userId, timezone),
      isToday ? getCurrentFitnessSummary(userId, prisma, { timezone }) : null
    ])

  const streams = streamMap.get(workout.id) ?? null
  const ftp = await findShownFtp(userId, workout, workout.ftp || profile?.ftp)
  const zones = resolveWorkoutZones(profile, user, defaultProfile, workout.type)
  const maxHr = profile?.maxHr || user.maxHr
  const newSince = date.getTime() - NEW_ATHLETE_DAYS * DAY_MS
  const isNew =
    !history.some((entry) => entry.date.getTime() < newSince) &&
    !(await prisma.workout.findFirst({
      where: { userId, date: { lt: new Date(newSince) } },
      select: { id: true }
    }))

  return {
    language,
    distanceUnits: user.distanceUnits,
    timezone,
    workout: toSession(workout),
    streams: streams && {
      time: streams.time as number[] | null,
      watts: measuredPower(streams as any) as (number | null)[] | null,
      heartrate: streams.heartrate as number[] | null,
      distance: streams.distance as number[] | null,
      speed: streams.velocity as number[] | null
    },
    powerZones: ftp ? zones.power : [],
    hrZones: zones.hr,
    ftp,
    lthr: profile?.lthr || user.lthr || (maxHr ? Math.round(maxHr * 0.85) : null),
    warmupSeconds: decouplingWarmupMinutes(profile) * 60,
    efforts: findEfforts(workout, streams, resolveIntervalRefs(workout, profile, user)),
    records,
    history: history.map(toSession),
    isNew,
    plan: workout.plannedWorkout && {
      durationSec: workout.plannedWorkout.durationSec,
      load: workout.plannedWorkout.tss
    },
    next,
    event,
    fitness: loads?.day ? { ctl: loads.ctl, atl: loads.atl } : null
  }
}
