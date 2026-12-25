import { getUserLocalDate } from './date'

const DAY_MS = 24 * 60 * 60 * 1000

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
