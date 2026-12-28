import { isPlannedNote } from '../../../shared/planned-note'
import { eventDayCount } from '../../../shared/event-dates'
import { adaptiveSport } from '../../../shared/adaptive-sports'
import { enduranceRaceSport } from '../../../shared/race-plan'
import { isWholeSession, sportFamily } from '../../../shared/sport-family'
import { mayLackStartTime } from '../../../shared/undated-start'
import {
  formatDateUTC,
  getEndOfLocalDateUTC,
  getStartOfLocalDateUTC,
  getTimestampDateKey
} from '../date'
import { prisma } from '../db'
import { parseEventStartTime } from '../event-schedule'
import { getWorkoutDate } from '../nutrition-domain/workout'

const MINUTE_MS = 60 * 1000
const DAY_MS = 24 * 60 * MINUTE_MS

/** A watch is often started a little before the gun. */
const EARLY_START_MS = 10 * MINUTE_MS

type RaceKind = NonNullable<ReturnType<typeof enduranceRaceSport>>
type Session = { type?: string | null; durationSec?: number | null }

/** Typical effort of a race, as a share of the threshold. */
function raceIntensity(hours: number) {
  if (hours < 3) return 0.85
  return hours < 6 ? 0.8 : 0.7
}

function canBeSport({ type }: Session, kind: RaceKind, raceType?: string | null) {
  const name = (type || '').toLowerCase()
  if (/^(workout|other|race|event|)$/.test(name)) return true
  const adaptive = adaptiveSport(name)
  const raceAdaptive = adaptiveSport(raceType)
  if (adaptive || raceAdaptive) return adaptive === raceAdaptive
  if (isWholeSession(name)) return kind === 'TRIATHLON'
  if (/multi/.test(name)) return true
  const family = sportFamily(name)
  if (kind === 'RUN') return family === 'Run'
  if (kind === 'RIDE') return family === 'Ride'
  return family === 'Run' || family === 'Ride' || family === 'Swim'
}

/** A warm-up is much shorter than the race. A plan without a duration can be the race. */
function isLongEnough(sessions: Session[], raceSec: number) {
  if (sessions.length === 0) return false
  if (sessions.some((session) => !session.durationSec)) return true
  return sessions.reduce((sum, session) => sum + session.durationSec!, 0) >= raceSec / 2
}

/** For a part of a race, the length of the whole race: it decides what the part is fueled with. */
type StandIn = { raceDurationSec?: number }

/** The sessions that stand for a race, for each list of race sessions that was loaded. */
const standIns = new WeakMap<object, Map<string, StandIn>>()

/** Marks the planned and recorded sessions that stand for a race, so that they are fueled as one. */
export function markRaces<T>(sessions: T[], races: object): T[] {
  const byId = standIns.get(races)
  if (!byId?.size) return sessions
  return sessions.map((session: any) => {
    const standIn = byId.get(session.id) ?? byId.get(session.plannedWorkoutId)
    return standIn ? { ...session, isRace: true, ...standIn } : session
  })
}

/** The sessions that are the race itself, or its parts, without a warm-up next to them. */
function raceParts<T extends Session>(sessions: T[], kind: RaceKind, raceDurationSec: number) {
  const length = (session: T) => session.durationSec || raceDurationSec
  const longest = sessions.reduce((a, b) => (length(b) > length(a) ? b : a))
  const isLeg = kind === 'TRIATHLON' && /^(Run|Ride|Swim)$/.test(sportFamily(longest.type) ?? '')
  return !isLeg && length(longest) >= raceDurationSec / 2
    ? { parts: [longest], standIn: {} }
    : { parts: sessions, standIn: { raceDurationSec } }
}

type Race = { kind: RaceKind; dateKey: string; session: Session & { startTime: string | null } }

/** Nobody does two races at once. Without both start times, the sport tells them apart. */
function isSameRace(a: Race, b: Race) {
  if (a.dateKey !== b.dateKey) return false
  if (!a.session.startTime || !b.session.startTime) return a.kind === b.kind
  const span = ({ session }: Race) => {
    const [hour, minute] = session.startTime!.split(':').map(Number)
    const start = (hour! * 60 + minute!) * 60
    return { start, end: start + session.durationSec! }
  }
  const [first, second] = [span(a), span(b)]
  return first.start < second.end && second.start < first.end
}

/**
 * The races between two calendar days that nothing else on the calendar stands for, in the shape of
 * planned workouts, so that their day is fueled for them. Left out are races with an imported or
 * planned workout, those already recorded, and events over several days or without an expected time.
 * Never throws: a day is then planned without its race.
 */
export async function loadRaceSessions(
  userId: string,
  from: Date,
  to: Date,
  timezone: string
): Promise<any[]> {
  try {
    const events = await prisma.event.findMany({
      where: {
        userId,
        expectedDuration: { gt: 0 },
        date: {
          gte: new Date(`${formatDateUTC(from)}T00:00:00Z`),
          // Some events are stored at noon of their day
          lt: new Date(Date.parse(`${formatDateUTC(to)}T00:00:00Z`) + DAY_MS)
        }
      },
      orderBy: { date: 'asc' },
      select: {
        id: true,
        externalId: true,
        source: true,
        title: true,
        date: true,
        endDate: true,
        startTime: true,
        type: true,
        subType: true,
        distance: true,
        expectedDuration: true
      }
    })
    const races = events.flatMap((event) => {
      const kind: RaceKind | null = enduranceRaceSport(event)
      if (!kind || !event.expectedDuration || eventDayCount(event) > 1) return []
      const dateKey = formatDateUTC(event.date)
      const session = {
        id: event.id,
        userId,
        title: event.title,
        type: event.type,
        date: new Date(`${dateKey}T00:00:00Z`),
        startTime: parseEventStartTime(event.startTime ?? '') || null,
        durationSec: Math.round(event.expectedDuration * 3600),
        distanceMeters: event.distance ? event.distance * 1000 : null,
        workIntensity: raceIntensity(event.expectedDuration),
        fuelingStrategy: 'HIGH_CARB',
        isRace: true,
        completed: false,
        completionStatus: 'PENDING'
      }
      return [{ event, kind, dateKey, session }]
    })
    if (races.length === 0) return []

    const firstKey = races[0]!.dateKey
    const lastKey = races.at(-1)!.dateKey
    const importedId = ({ event }: (typeof races)[number]) =>
      event.source === 'intervals' ? event.externalId : null
    const importedIds = races.flatMap((race) => importedId(race) || [])
    const [planned, recorded] = await Promise.all([
      prisma.plannedWorkout.findMany({
        where: {
          userId,
          OR: [
            { date: { gte: new Date(firstKey), lte: new Date(lastKey) } },
            { externalId: { in: importedIds } }
          ]
        },
        select: {
          id: true,
          externalId: true,
          date: true,
          type: true,
          durationSec: true,
          category: true,
          startTime: true,
          completionStatus: true
        }
      }),
      prisma.workout.findMany({
        where: {
          userId,
          isDuplicate: false,
          date: {
            gte: getStartOfLocalDateUTC(timezone, firstKey),
            lte: getEndOfLocalDateUTC(timezone, lastKey)
          }
        },
        select: { id: true, date: true, type: true, durationSec: true, externalId: true }
      })
    ])

    const startsDuring = (recording: { date: Date }, { session }: (typeof races)[number]) => {
      if (!session.startTime) return false
      const start = getWorkoutDate({ ...session, source: 'planned' }, timezone)
      const time = recording.date.getTime()
      return time >= start - EARLY_START_MS && time < start + session.durationSec * 1000
    }

    /** False only when both times are known and the session is over before or begins after it. */
    const canOverlap = (
      startsAt: number | null,
      durationSec: number | null,
      { session }: (typeof races)[number]
    ) => {
      if (!session.startTime || startsAt === null) return true
      const start = getWorkoutDate({ ...session, source: 'planned' }, timezone)
      const reachesStart = durationSec
        ? startsAt + durationSec * 1000 > start
        : startsAt >= start - EARLY_START_MS
      return reachesStart && startsAt < start + session.durationSec * 1000
    }
    const plannedStart = (plan: (typeof planned)[number]) =>
      plan.startTime ? getWorkoutDate({ ...plan, source: 'planned' }, timezone) : null
    // Only an old hand-made entry can hold its day at midnight UTC instead of a time
    const recordedStart = (workout: { date: Date; externalId: string | null }) =>
      mayLackStartTime(workout) && workout.date.getTime() % DAY_MS === 0
        ? null
        : workout.date.getTime()

    // A session stands for one race only: the one that it has been counted for
    const taken = new Map<object, (typeof races)[number]>()
    const isFree = (session: object, race: (typeof races)[number]) => {
      const owner = taken.get(session)
      return !owner || isSameRace(owner, race)
    }
    const marked = new Map<string, StandIn>()
    const take = (sessions: (Session & { id: string })[], race: (typeof races)[number]) => {
      const { parts, standIn } = raceParts(sessions, race.kind, race.session.durationSec)
      for (const { id } of parts) marked.set(id, standIn)
      let seconds = 0
      for (const session of sessions) {
        taken.set(session, race)
        seconds += session.durationSec || race.session.durationSec
        if (seconds >= race.session.durationSec / 2) break
      }
    }

    const open = races.filter((race) => {
      const { event, kind, dateKey, session } = race
      // What was planned or recorded for another race of the day says nothing about this one
      const otherRaces = races.filter(
        (other) => other.dateKey === dateKey && other !== race && !isSameRace(other, race)
      )
      // Also a skipped one: the athlete does not start, or another workout took its place
      const imports = planned.filter(
        (plan) => importedIds.includes(event.externalId!) && plan.externalId === event.externalId
      )
      if (imports.length > 0) {
        imports.forEach((plan) => marked.set(plan.id, {}))
        return false
      }

      // The legs of a triathlon can be planned and recorded one by one
      const plans = planned.filter(
        (plan) =>
          !isPlannedNote(plan) &&
          plan.completionStatus !== 'SKIPPED' &&
          formatDateUTC(plan.date) === dateKey &&
          !otherRaces.some((other) => plan.externalId && plan.externalId === importedId(other)) &&
          canBeSport(plan, kind, event.type) &&
          canOverlap(plannedStart(plan), plan.durationSec, race) &&
          isFree(plan, race)
      )
      if (isLongEnough(plans, session.durationSec)) {
        take(plans, race)
        return false
      }

      const recordings = recorded.filter(
        (workout) =>
          getTimestampDateKey(workout.date, timezone) === dateKey &&
          canBeSport(workout, kind, event.type) &&
          (startsDuring(workout, race) ||
            !otherRaces.some((other) => startsDuring(workout, other))) &&
          // A warm-up before the start or a session after the finish is not the race
          canOverlap(recordedStart(workout), workout.durationSec, race) &&
          isFree(workout, race)
      )
      const startedInRace = recordings.filter((recording) => startsDuring(recording, race))
      if (startedInRace.length === 0 && !isLongEnough(recordings, session.durationSec)) return true
      take(startedInRace.length ? startedInRace : recordings, race)
      return false
    })

    // The same race can be saved twice, from the catalog and by hand: the longer one counts
    const kept: typeof open = []
    for (const race of [...open].sort((a, b) => b.session.durationSec - a.session.durationSec)) {
      if (!kept.some((other) => isSameRace(race, other))) kept.push(race)
    }
    const sessions = open.filter((race) => kept.includes(race)).map(({ session }) => session)
    standIns.set(sessions, marked)
    return sessions
  } catch (error) {
    console.warn('[loadRaceSessions] Could not read the races:', error)
    return []
  }
}
