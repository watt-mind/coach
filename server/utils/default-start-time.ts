import type { Prisma } from '@prisma/client'
import { prisma } from './db'
import { normalizeStartTime } from './planned-start-time'

/**
 * Start time for a new planned workout: the given one, else the athlete's default.
 * Both are HH:mm wall-clock times in the athlete's own timezone. Rest days get no default.
 */
export function resolveNewWorkoutStartTime(
  explicit: string | null | undefined,
  type: string | null | undefined,
  defaultStartTime: string | null | undefined
): string | null {
  if (explicit) return normalizeStartTime(explicit)
  if (type === 'Rest') return null
  return defaultStartTime || null
}

export async function getDefaultWorkoutStartTime(
  userId: string,
  client: Prisma.TransactionClient | typeof prisma = prisma
): Promise<string | null> {
  const user = await client.user.findUnique({
    where: { id: userId },
    select: { defaultWorkoutStartTime: true }
  })
  return user?.defaultWorkoutStartTime ?? null
}
