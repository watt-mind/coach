import { prisma } from './db'
import { pbDetectionService } from './services/pbDetectionService'
import { dispatchTask } from './task-dispatcher'

/** Has the records that the visible workout cannot show worked out again, outside the request. */
export async function queueUnsupportedRecords(userId: string, primaryId: string) {
  const types = await pbDetectionService.removeUnsupported(userId, primaryId)
  if (types.length === 0) return
  await dispatchTask(
    'rebuild-personal-bests',
    { userId, mode: 'rebuild', types },
    { concurrencyKey: userId, tags: [`user:${userId}`] }
  ).catch(async (error) => {
    console.error('[MergedRecords] Failed to enqueue personal best rebuild:', error)
    // The next visit of the records then rebuilds them all.
    await prisma.user
      .update({ where: { id: userId }, data: { personalBestsBackfilledAt: null } })
      .catch(() => {})
  })
}
