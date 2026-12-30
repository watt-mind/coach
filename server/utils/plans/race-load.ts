import { eventDays } from '../../../shared/event-dates'
import { formatDateUTC } from '../date'
import { prisma } from '../db'
import { isRacing, notEndedEventWhere } from '../event-schedule'
import { loadRaceSessions } from '../nutrition/race-sessions'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The load of the races that no planned or recorded session stands for, on the calendar days from
 * `from` to `to`, for a fitness forecast. A race with an expected time is rated by it. The others are
 * listed as unknown, unless `planned` has a load on their day or the day is `from`.
 * Never throws: a forecast is then made without them.
 */
export async function loadRaceLoads(
  userId: string,
  from: Date,
  to: Date,
  timezone: string,
  planned: { date: Date; tss: number | null }[]
) {
  const sessions = await loadRaceSessions(userId, from, to, timezone)
  const workloads: { date: Date; tss: number }[] = sessions.map((race) => ({
    date: race.date,
    tss: Math.round((race.durationSec / 3600) * race.workIntensity ** 2 * 100)
  }))

  let events: {
    title: string
    date: Date
    endDate: Date | null
    priority: string | null
    subType: string | null
  }[] = []
  try {
    events = await prisma.event.findMany({
      where: { userId, ...notEndedEventWhere(from), date: { lt: new Date(to.getTime() + DAY_MS) } },
      orderBy: { date: 'asc' },
      select: { title: true, date: true, endDate: true, priority: true, subType: true }
    })
  } catch (error) {
    console.warn('[loadRaceLoads] Could not read the races:', error)
  }
  const covered = new Set(
    [...workloads, ...planned.filter(({ tss }) => tss)].map(({ date }) => formatDateUTC(date))
  )
  const [first, last] = [formatDateUTC(from), formatDateUTC(to)]
  const unknown = events
    .filter(isRacing)
    .flatMap((event) => eventDays(event).map((date) => ({ date, title: event.title })))
    .filter(({ date }) => date > first && date <= last && !covered.has(date))

  return { workloads, unknown }
}

/** What an AI prompt says beside a forecast that lacks a race. */
export function describeUnknownRaceLoads(unknown: { date: string; title: string }[]) {
  if (!unknown.length) return ''
  const days = unknown.map(({ date, title }) => `${date} (${title})`).join(', ')
  return `The load of the race on these days is unknown: ${days}. The forecast has no load for it, so these are no rest days, and fitness and form from the first of them on are not reliable.`
}
