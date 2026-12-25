import { prisma } from './db'

/**
 * The day to store a provider record under. Imports used to file records under the UTC day, so a
 * record that is already stored there stays there: a later sync must not add a second copy.
 */
export async function resolveWellnessDay(
  userId: string,
  localDay: Date,
  utcDay: Date,
  isStored: (row: { rawJson: any; updatedAt: Date }) => boolean
): Promise<Date> {
  if (localDay.getTime() === utcDay.getTime()) return localDay

  const row = await prisma.wellness.findUnique({
    where: { userId_date: { userId, date: utcDay } },
    select: { rawJson: true, updatedAt: true }
  })
  return row && isStored(row) ? utcDay : localDay
}
