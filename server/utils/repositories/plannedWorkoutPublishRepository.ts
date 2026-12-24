import { prisma } from '../db'

export const plannedWorkoutPublishRepository = {
  async getByProvider(plannedWorkoutId: string, provider: string) {
    return prisma.plannedWorkoutPublishTarget.findUnique({
      where: {
        plannedWorkoutId_provider: {
          plannedWorkoutId,
          provider
        }
      }
    })
  },

  /**
   * Refreshes the target of an event that was updated. An imported event does not get a target, and
   * whether Coach Watts created the event stays as recorded. That record does not carry over to a
   * different event.
   */
  async markUpdated(plannedWorkoutId: string, provider: string, externalId: string) {
    const data = { externalId, status: 'SYNCED', error: null, lastSyncedAt: new Date() }
    const moved = await prisma.plannedWorkoutPublishTarget.updateMany({
      where: {
        plannedWorkoutId,
        provider,
        AND: [{ externalId: { not: null } }, { externalId: { not: externalId } }]
      },
      data: { ...data, createdByCoachWatts: false }
    })
    if (moved.count > 0) return moved

    return prisma.plannedWorkoutPublishTarget.updateMany({
      where: { plannedWorkoutId, provider, externalId },
      data
    })
  },

  async upsert(
    plannedWorkoutId: string,
    provider: string,
    data: {
      externalId?: string | null
      createdByCoachWatts?: boolean
      scheduleId?: string | null
      status?: string
      error?: string | null
      lastSyncedAt?: Date | null
    }
  ) {
    return prisma.plannedWorkoutPublishTarget.upsert({
      where: {
        plannedWorkoutId_provider: {
          plannedWorkoutId,
          provider
        }
      },
      create: {
        plannedWorkoutId,
        provider,
        externalId: data.externalId ?? null,
        createdByCoachWatts: data.createdByCoachWatts,
        scheduleId: data.scheduleId ?? null,
        status: data.status || 'PENDING',
        error: data.error ?? null,
        lastSyncedAt: data.lastSyncedAt ?? null
      },
      update: {
        externalId: data.externalId,
        createdByCoachWatts: data.createdByCoachWatts,
        scheduleId: data.scheduleId,
        status: data.status,
        error: data.error,
        lastSyncedAt: data.lastSyncedAt
      }
    })
  }
}
