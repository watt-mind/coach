import type { InsightState } from '../../shared/onboarding-status'
import { prisma } from './db'
import { resolveOnboardingStatus } from './onboarding-status'
import { checkQuota } from './quotas/engine'
import { dispatchTask } from './task-dispatcher'
import { publishTaskRunStartedEvent } from './task-run-events'

const PROFILE_DAYS = 30

/**
 * Starts the first athlete profile once a new athlete's workouts are there, whichever way they
 * came in. Only the sync of all apps does this otherwise, and nobody starts that one while setting
 * up. Safe to call again: it does nothing unless the profile can be made now.
 *
 * @param retry Also start when an earlier profile has failed.
 */
export async function startFirstInsight(
  userId: string,
  { retry = false }: { retry?: boolean } = {}
): Promise<InsightState> {
  const { insightState } = await resolveOnboardingStatus(userId)
  if (insightState !== 'available' && !(retry && insightState === 'failed')) return insightState

  await checkQuota(userId, 'athlete_profile_generation')

  const startedAt = new Date()
  const report = await prisma.$transaction(async (tx) => {
    // Two open tabs ask at the same time.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`first-insight:${userId}`}))`
    const newer = await tx.report.findFirst({
      where: {
        userId,
        type: 'ATHLETE_PROFILE',
        ...(retry ? { status: { in: ['QUEUED', 'PENDING', 'PROCESSING'] } } : {}),
        createdAt: { gte: new Date(startedAt.getTime() - 60_000) }
      },
      select: { id: true }
    })
    if (newer) return null
    return tx.report.create({
      data: {
        userId,
        type: 'ATHLETE_PROFILE',
        status: 'QUEUED',
        dateRangeStart: new Date(startedAt.getTime() - PROFILE_DAYS * 24 * 60 * 60 * 1000),
        dateRangeEnd: startedAt
      }
    })
  })
  if (!report) return 'running'

  try {
    const handle = await dispatchTask(
      'generate-athlete-profile',
      { userId, reportId: report.id, source: 'AUTOMATIC' },
      { concurrencyKey: userId, tags: [`user:${userId}`, `report:${report.id}`] }
    )
    await publishTaskRunStartedEvent(userId, 'generate-athlete-profile', handle)
  } catch (error) {
    // Nothing will ever finish this report.
    await prisma.report.updateMany({
      where: { id: report.id, status: 'QUEUED' },
      data: { status: 'FAILED' }
    })
    throw error
  }

  return 'running'
}
