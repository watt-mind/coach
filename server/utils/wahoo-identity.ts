import { prisma } from './db'

/**
 * Wahoo workouts with a FIT file used to be stored under the `fit_file` source. Give such a row
 * its provider identity back, so that the upsert matches it instead of adding a second copy.
 */
export async function restoreWahooIdentity(userId: string, externalId: string) {
  const current = await prisma.workout.findUnique({
    where: { userId_source_externalId: { userId, source: 'wahoo', externalId } },
    select: { id: true }
  })
  if (current) return

  const stored = await prisma.workout.findUnique({
    where: { userId_source_externalId: { userId, source: 'fit_file', externalId } },
    select: { id: true, rawJson: true }
  })
  // Only the Wahoo import saves a Wahoo workout as the raw data of a FIT file.
  const raw = stored?.rawJson as Record<string, any> | null | undefined
  if (!stored || raw?.workout_type_id === undefined) return
  if (String(raw.id) !== externalId.replace(/_session_\d+$/, '')) return

  await prisma.workout.update({ where: { id: stored.id }, data: { source: 'wahoo' } })
}
