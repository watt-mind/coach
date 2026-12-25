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
