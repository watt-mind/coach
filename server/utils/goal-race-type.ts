import type { Prisma } from '@prisma/client'
import { sportForRaceType } from '../../shared/race-types'
import { sportFamily } from '../../shared/sport-family'
import { prisma } from './db'
import { updateEventForUser, updateEventInTransaction } from './event-service'

/** What the mobile app sends for an event whose race type it doesn't know. */
const APP_PRESELECTED_RACE_TYPE = 'Road Race'

type RacedEvent = { type?: string | null; subType?: string | null }

/** Undefined when neither the type nor the race type of the event says so. */
function eventSport({ type, subType }: RacedEvent) {
  if (type && !/^(race|other)$/i.test(type)) return sportFamily(type) ?? type
  return sportForRaceType(subType)
}

/** Whether a race type that came without a sign that the athlete picked it can be believed. */
function isLikelyRaceType(event: RacedEvent, raceType: string, sport: string) {
  if (raceType === APP_PRESELECTED_RACE_TYPE && !sportForRaceType(event.subType)) return false
  const current = eventSport(event)
  return !current || current === sport
}

/**
 * Stores the race type chosen for a goal on the event it was chosen for: the named one, or the
 * only linked one. With several events and none named, no event is changed.
 * Unless the athlete picked it (`isChosen`), it must fit the event: the mobile app sends one with
 * every event goal, also when the athlete never looked at it.
 * With `tx`, the change is a part of that transaction, and the returned function has to be called
 * once it is committed.
 */
export async function applyGoalRaceType(options: {
  userId: string
  raceType: string | null | undefined
  isChosen?: boolean
  linkedEventIds: string[]
  eventId?: string | null
  tx?: Prisma.TransactionClient
}) {
  const { userId, raceType, isChosen, linkedEventIds, eventId, tx } = options
  const sport = sportForRaceType(raceType)
  if (!raceType || !sport) return

  const onlyEventId = linkedEventIds.length === 1 ? linkedEventIds[0] : undefined
  const targetId = eventId && linkedEventIds.includes(eventId) ? eventId : onlyEventId
  if (!targetId) return

  const existing = await (tx ?? prisma).event.findFirst({ where: { id: targetId, userId } })
  if (!existing || (!isChosen && !isLikelyRaceType(existing, raceType, sport))) return

  // A more exact type of the same sport, such as VirtualRide, stays
  const type = sportFamily(existing.type) === sport ? existing.type : sport
  if (type === existing.type && raceType === existing.subType) return

  // Otherwise the next import from Intervals.icu brings the old sport back. An event without a
  // race priority is left alone: sending it would turn it into a workout there.
  const isIntervalsRace =
    existing.source === 'intervals' && ['A', 'B', 'C'].includes(existing.priority ?? '')
  const change = { type, subType: raceType }
  const how = { publish: type !== existing.type && isIntervalsRace }
  if (tx) return updateEventInTransaction(tx, userId, targetId, change, undefined, how)
  await updateEventForUser(userId, targetId, change, undefined, how)
}
