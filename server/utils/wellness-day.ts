import { prisma } from './db'

const DAY_MS = 24 * 60 * 60 * 1000

type StoredRow = { rawJson: any; updatedAt: Date }

/**
 * The day to store a provider record under. A record that is already stored stays on its day: a
 * later sync must not add a second copy. That day can differ from the local day because imports
 * used to file records under the UTC day, and because the athlete can change the timezone.
 */
export async function resolveWellnessDay(
  userId: string,
  localDay: Date,
  utcDay: Date,
  isStored: (row: StoredRow) => boolean,
  /** Recognises a record of an old import, which can only be on the UTC day. */
  isStoredByOldImport: (row: StoredRow) => boolean = () => false
): Promise<Date> {
  const rows = await prisma.wellness.findMany({
    where: {
      userId,
      date: {
        gte: new Date(utcDay.getTime() - DAY_MS),
        lte: new Date(utcDay.getTime() + DAY_MS)
      }
    },
    select: { date: true, rawJson: true, updatedAt: true },
    orderBy: { date: 'asc' }
  })
  const isOn = (day: Date) => (row: { date: Date }) => row.date.getTime() === day.getTime()

  const stored = rows.filter(isStored)
  const storedRow = stored.find(isOn(localDay)) ?? stored[0]
  if (storedRow) return storedRow.date

  const utcRow = rows.find(isOn(utcDay))
  return utcRow && isStoredByOldImport(utcRow) ? utcDay : localDay
}
