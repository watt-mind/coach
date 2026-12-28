import type { AthleteJourneyEvent, Prisma } from '@prisma/client'
import { prisma } from '../db'
import { resetAnalysesOfLoggedEvent } from './wellnessEventService'

export const JOURNEY_EVENT_EDIT_ATTEMPTS = 3

/**
 * Saves a correction of an event as it was read. The stored explanation belongs to the time and the
 * kind, so when another edit changed one of them in between, nothing is saved and null comes back.
 */
export async function updateJourneyEventAsRead(
  read: AthleteJourneyEvent,
  data: Prisma.AthleteJourneyEventUpdateInput
) {
  const { id, timestamp, category, eventType } = read
  try {
    const updated = await prisma.athleteJourneyEvent.update({
      where: { id, timestamp, category, eventType },
      data
    })
    await resetAnalysesOfLoggedEvent(read, updated)
    return updated
  } catch (error: any) {
    if (error?.code !== 'P2025') throw error
    return null
  }
}
