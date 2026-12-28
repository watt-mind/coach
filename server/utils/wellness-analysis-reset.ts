import { Prisma } from '@prisma/client'
import { prisma } from './db'
import { applyMeasurementCorrections } from './services/bodyMeasurementService'

// How many later days name a value in their analysis: the wellness events of two weeks and the list
// of the last five days. One day hardly moves a 30-day average, and the plans allow only a few
// analyses a week, so the averages alone do not drop a month of them.
export const ANALYSIS_LOOKBACK_DAYS = 14
const EVENTS = ['date', 'injury']
const LISTED = [
  'hrv',
  'restingHr',
  'sleepHours',
  'sleepSecs',
  'hrvSdnn',
  'recoveryScore',
  'readiness'
]

const DAY_MS = 86_400_000
const RESET = { aiAnalysisJson: Prisma.DbNull, aiAnalysisStatus: 'NOT_STARTED', aiAnalyzedAt: null }
// Also the running ones: without its claim on the day, a run does not store an answer from old values.
const WRITTEN = { in: ['COMPLETED', 'PROCESSING'] }

/** How many days after a changed one have an analysis that names the change. */
export function analysisDaysAfter(changedFields: string[], eventsChanged: boolean) {
  const changes = (fields: string[]) => changedFields.some((field) => fields.includes(field))
  return eventsChanged || changes(EVENTS) ? ANALYSIS_LOOKBACK_DAYS : changes(LISTED) ? 4 : 0
}

/** Drops the stored analyses of later days that were written with what the athlete changed. */
export async function resetLaterAnalyses(
  userId: string,
  changedDays: Date[],
  changedFields: string[],
  eventsChanged: boolean,
  db: Prisma.TransactionClient = prisma
) {
  const days = analysisDaysAfter(changedFields, eventsChanged)
  if (days === 0) return

  await db.wellness.updateMany({
    where: {
      userId,
      aiAnalysisStatus: WRITTEN,
      OR: changedDays.map((day) => ({
        date: { gt: day, lte: new Date(day.getTime() + days * DAY_MS) }
      }))
    },
    data: RESET
  })
}

/**
 * Drops the stored analyses of every day that had one of these wellness events, such as an illness,
 * in its context. A new event drops nothing: an analysis without it is not wrong.
 */
export async function resetAnalysesOfEvents(
  userId: string,
  events: Array<{ startDate: Date; endDate: Date }>,
  db: Prisma.TransactionClient = prisma
) {
  if (events.length === 0) return
  await db.wellness.updateMany({
    where: {
      userId,
      aiAnalysisStatus: WRITTEN,
      OR: events.map(({ startDate, endDate }) => ({
        date: {
          gte: startDate,
          lte: new Date(endDate.getTime() + ANALYSIS_LOOKBACK_DAYS * DAY_MS)
        }
      }))
    },
    data: RESET
  })
}

/**
 * Runs a change of a measurement that belongs to the wellness record `wellnessId`, and drops the
 * analyses of the days whose weight it changed.
 */
export async function withAnalysesFollowingWeight<T>(
  userId: string,
  wellnessId: string | null,
  days: Date[],
  write: () => Promise<T>
): Promise<T> {
  const rows = await prisma.wellness.findMany({
    where: {
      userId,
      OR: [
        ...(wellnessId ? [{ id: wellnessId }] : []),
        { date: { in: days.map((day) => new Date(Math.floor(day.getTime() / DAY_MS) * DAY_MS)) } }
      ]
    },
    select: { id: true, date: true, weight: true }
  })
  const before = await applyMeasurementCorrections(userId, rows)
  const result = await write()
  const after = await applyMeasurementCorrections(userId, rows)
  const changed = rows.filter((_, index) => before[index]!.weight !== after[index]!.weight)
  if (changed.length > 0) {
    await prisma.wellness.updateMany({
      where: { userId, id: { in: changed.map(({ id }) => id) }, aiAnalysisStatus: WRITTEN },
      data: RESET
    })
  }
  return result
}
