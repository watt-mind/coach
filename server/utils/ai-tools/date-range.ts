import { buildInvalidCalendarDateResult, parseCalendarDate } from '../date'
import { refuseWrite } from './write-refusal'

/**
 * The days that a tool was asked for. `new Date` would read 30 February as a day in March, and a
 * reversed range as a range without data.
 */
export function parseToolDateRange(start_date?: string, end_date?: string) {
  const input = { start_date, end_date }
  const days: { start?: Date; end?: Date } = {}
  for (const [key, field] of [
    ['start', 'start_date'],
    ['end', 'end_date']
  ] as const) {
    const value = input[field]
    if (!value) continue
    const day = parseCalendarDate(value)
    if (!day) {
      return { error: refuseWrite(buildInvalidCalendarDateResult(field, value, input)) }
    }
    days[key] = day
  }
  if (days.start && days.end && days.start > days.end) {
    return {
      error: refuseWrite({ error: 'start_date must be on or before end_date' })
    }
  }
  return days
}
