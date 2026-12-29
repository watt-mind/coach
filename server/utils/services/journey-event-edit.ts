import type { AthleteJourneyEvent, JourneyEventType, Prisma } from '@prisma/client'
import { prisma } from '../db'
import { resetAnalysesOfLoggedEvent } from './wellnessEventService'

export const JOURNEY_EVENT_EDIT_ATTEMPTS = 3

/**
 * The type that a correction saves. What the old type said about the old category, an illness say,
 * is not true of a new one.
 */
export const correctedEventType = (
  existing: Pick<AthleteJourneyEvent, 'category'>,
  { category, eventType }: Partial<Pick<AthleteJourneyEvent, 'category' | 'eventType'>>
): JourneyEventType | undefined =>
  eventType ?? (category && category !== existing.category ? 'SYMPTOM' : undefined)

/** Matches an event only while it says what it said when it was read. */
const asRead = ({
  id,
  timestamp,
  category,
  eventType,
  severity,
  description
}: AthleteJourneyEvent) => ({ id, timestamp, category, eventType, severity, description })

/** Saves a correction of an event as it was read. Null when another edit changed it in between. */
export async function updateJourneyEventAsRead(
  read: AthleteJourneyEvent,
  data: Prisma.AthleteJourneyEventUpdateInput
) {
  try {
    const updated = await prisma.athleteJourneyEvent.update({
      where: asRead(read),
      data
    })
    await resetAnalysesOfLoggedEvent(read, updated)
    return updated
  } catch (error: any) {
    if (error?.code !== 'P2025') throw error
    return null
  }
}

/** Deletes an event as it was read. False when another edit changed or deleted it in between. */
export async function deleteJourneyEventAsRead(read: AthleteJourneyEvent) {
  try {
    await prisma.athleteJourneyEvent.delete({ where: asRead(read) })
  } catch (error: any) {
    if (error?.code !== 'P2025') throw error
    return false
  }
  await resetAnalysesOfLoggedEvent(read)
  return true
}
