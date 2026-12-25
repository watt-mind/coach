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
