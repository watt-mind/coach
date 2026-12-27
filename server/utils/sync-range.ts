import { getStartOfDaysAgoUTC, getUserLocalDate } from './date'

const DAY_MS = 24 * 60 * 60 * 1000

/** How far back the first import of a provider reaches. */
export const FIRST_IMPORT_DAYS: Record<string, number> = {
  intervals: 365,
  strava: 30,
  whoop: 90,
  withings: 90,
  oura: 90,
  wahoo: 90,
  polar: 90,
  rouvy: 30,
  hevy: 90,
  liftosaur: 90
}

export function getFirstImportStart(provider: string, days: number, timezone: string): Date {
  // Date-only APIs consume a calendar key. Instant APIs need the offset on the first day.
  if (['intervals', 'oura', 'yazio', 'ultrahuman'].includes(provider)) {
    return new Date(getUserLocalDate(timezone).getTime() - days * DAY_MS)
  }
  return getStartOfDaysAgoUTC(timezone, days)
}

/**
 * Kept in the settings of an integration while a long history import has not succeeded: where it
 * starts. Only the Intervals.icu import records it.
 */
export const HISTORY_START_KEY = 'historySyncStart'
/** How many runs have asked for that history, retries of a job included. */
export const HISTORY_TRIES_KEY = 'historySyncTries'
/** Three syncs of three attempts. A history that can never succeed must not fail every later sync. */
const MAX_HISTORY_TRIES = 9
/** Longer than any routine sync, shorter than the shortest history the athlete can ask for. */
const HISTORY_SYNC_DAYS = 14

export function getPendingHistoryStart(settings: unknown): Date | null {
  const value = (settings as Record<string, unknown> | null)?.[HISTORY_START_KEY]
  if (typeof value !== 'string') return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

const getHistoryTries = (settings: unknown) =>
  Number((settings as Record<string, unknown> | null)?.[HISTORY_TRIES_KEY]) || 0

/** The settings with the history that this run has to bring in, or null when it asks for less. */
export function withPendingHistory(settings: unknown, start: Date, now = new Date()) {
  if (now.getTime() - start.getTime() <= HISTORY_SYNC_DAYS * DAY_MS) return null
  const pending = getPendingHistoryStart(settings)
  if (pending && pending < start) return null
  return {
    ...(settings as Record<string, unknown> | null),
    [HISTORY_START_KEY]: start.toISOString(),
    [HISTORY_TRIES_KEY]: pending?.getTime() === start.getTime() ? getHistoryTries(settings) + 1 : 1
  }
}

/** The settings without the pending history once a run from `start` covered it, else null. */
export function withoutPendingHistory(settings: unknown, start: Date) {
  const pending = getPendingHistoryStart(settings)
  if (!pending || pending < start) return null
  const {
    [HISTORY_START_KEY]: _start,
    [HISTORY_TRIES_KEY]: _tries,
    ...rest
  } = settings as Record<string, unknown>
  return rest
}

/**
 * The start of a sync, moved back to the first import's while that has not succeeded. A retry or a
 * batch sync asks for a few days, and after it succeeds the older history is never asked for again.
 */
export function getSyncStart(
  integration: {
    provider: string
    initialSyncCompleted?: boolean | null
    lastSyncAt?: Date | null
    settings?: unknown
  },
  requested: Date,
  timezone: string
): Date {
  const days = FIRST_IMPORT_DAYS[integration.provider]
  if (!days) return requested

  const history = getPendingHistoryStart(integration.settings)
  const gaveUp = !!history && getHistoryTries(integration.settings) >= MAX_HISTORY_TRIES
  if (history && history < requested && !gaveUp) requested = history

  // Only Intervals.icu records its first import. The others have no `lastSyncAt` before it. Their
  // status says nothing: a later sync can fail too, for example on a rate limit, and asking for
  // more each time would keep it failing.
  const pending =
    integration.provider === 'intervals'
      ? integration.initialSyncCompleted === false && !gaveUp
      : !integration.lastSyncAt
  if (!pending) return requested

  const firstImportStart = getFirstImportStart(integration.provider, days, timezone)
  return firstImportStart < requested ? firstImportStart : requested
}

/**
 * The newest moment a sync of this provider asks for. Most take the end as an instant, so it is
 * now. The others read its calendar day, so it is the athlete's day as UTC midnight.
 */
export function getSyncEnd(provider: string, timezone: string): Date {
  const today = getUserLocalDate(timezone)
  switch (provider) {
    case 'intervals':
      return new Date(today.getTime() + 30 * DAY_MS) // Planned workouts lie ahead
    case 'oura':
      return new Date(today.getTime() + DAY_MS) // Some collections leave out the end day
    case 'yazio':
    case 'ultrahuman':
      return today
    default:
      return new Date()
  }
}
