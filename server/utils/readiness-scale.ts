import { prisma } from './db'

/** The athlete's Intervals.icu readiness scale, which decides how a small stored value reads. */
export async function getReadinessScale(userId: string): Promise<string | null> {
  try {
    const integration = await prisma.integration.findUnique({
      where: { userId_provider: { userId, provider: 'intervals' } },
      select: { settings: true }
    })
    return (integration?.settings as any)?.readinessScale || null
  } catch (error) {
    // Only the wording of a number depends on it; that must not stop a report or a chat.
    console.warn('[Readiness] Could not read the readiness scale', error)
    return null
  }
}

/** The readiness scales of several athletes, by user ID. */
export async function getReadinessScales(userIds: string[]): Promise<Map<string, string | null>> {
  if (userIds.length === 0) return new Map()
  try {
    const integrations = await prisma.integration.findMany({
      where: { userId: { in: userIds }, provider: 'intervals' },
      select: { userId: true, settings: true }
    })
    return new Map(
      integrations.map(({ userId, settings }) => [
        userId,
        (settings as any)?.readinessScale || null
      ])
    )
  } catch (error) {
    console.warn('[Readiness] Could not read the readiness scales', error)
    return new Map()
  }
}

/**
 * The history entries that `readinessOutOf` needs, by wellness ID, for reading many days at once.
 * A whole history can hold every sync of its day; a readiness over 10 needs none of it.
 */
export async function getReadinessHistories(
  rows: { id: string; readiness: number | null }[]
): Promise<Map<string, unknown>> {
  const ids = rows.flatMap(({ id, readiness }) =>
    readiness != null && readiness <= 10 ? [id] : []
  )
  if (ids.length === 0) return new Map()
  const histories = await prisma.$queryRaw<{ id: string; history: unknown }[]>`
    SELECT "id", jsonb_path_query_array(
      "history", '$[*] ? (exists(@.changes.readiness) || @.changes == "created")'
    ) AS "history"
    FROM "Wellness"
    WHERE "id" = ANY(${ids})`
  return new Map(histories.map(({ id, history }) => [id, history]))
}
