import { sportForRaceType } from '../../shared/race-types'
import { prisma } from './db'
import { syncEventToIntervals } from './intervals-sync'

/**
 * Stores the race type chosen for a goal on the event it was chosen for: the named one, or the
 * only linked one. With several events and none named, no event is changed.
 */
export async function applyGoalRaceType(options: {
  userId: string
  raceType: string | null | undefined
  linkedEventIds: string[]
  eventId?: string | null
}) {
  const { userId, raceType, linkedEventIds, eventId } = options
  const sport = sportForRaceType(raceType)
  if (!sport) return

  const onlyEventId = linkedEventIds.length === 1 ? linkedEventIds[0] : undefined
  const targetId = eventId && linkedEventIds.includes(eventId) ? eventId : onlyEventId
  if (!targetId) return

  const existing = await prisma.event.findFirst({ where: { id: targetId, userId } })
  if (!existing) return

  const updated = await prisma.event.update({
    where: { id: targetId },
    data: { type: sport, subType: raceType }
  })

  // Otherwise the next import from Intervals.icu brings the old sport back. An event without a
  // race priority is left alone: sending it would turn it into a workout there.
  const isIntervalsRace =
    updated.source === 'intervals' && ['A', 'B', 'C'].includes(updated.priority ?? '')
  if (existing.type !== sport && isIntervalsRace) {
    await syncEventToIntervals('UPDATE', updated, userId)
  }
}
