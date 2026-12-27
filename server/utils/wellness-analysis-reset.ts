import { Prisma } from '@prisma/client'
import { prisma } from './db'

// How many later days name a value in their analysis: the wellness events of two weeks and the list
// of the last five days. One day hardly moves a 30-day average, and the plans allow only a few
// analyses a week, so the averages alone do not drop a month of them.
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

/** Drops the stored analyses of later days that were written with what the athlete changed. */
export async function resetLaterAnalyses(
  userId: string,
  changedDays: Date[],
  changedFields: string[],
  eventsChanged: boolean,
  db: Prisma.TransactionClient = prisma
) {
  const changes = (fields: string[]) => changedFields.some((field) => fields.includes(field))
  const days = eventsChanged || changes(EVENTS) ? 14 : changes(LISTED) ? 4 : 0
  if (days === 0) return

  await db.wellness.updateMany({
    where: {
      userId,
      aiAnalysisStatus: 'COMPLETED',
      OR: changedDays.map((day) => ({
        date: { gt: day, lte: new Date(day.getTime() + days * 86_400_000) }
      }))
    },
    data: { aiAnalysisJson: Prisma.DbNull, aiAnalysisStatus: 'NOT_STARTED', aiAnalyzedAt: null }
  })
}
