import { getUserLocalDate } from './date'

/** Report types whose period is nothing but the nutrition days they analyzed. */
export const NUTRITION_DAY_REPORTS = ['LAST_3_NUTRITION', 'LAST_7_NUTRITION']

/**
 * The calendar days a report covers. The stored date range is a pair of instants, which fall on
 * other days once the athlete's time zone changes. A nutrition report takes the days from the
 * entries linked to it, another one from the time zone stored with it. Older reports have none.
 */
export function coveredDays(
  report: { type: string; dateRangeStart: Date; dateRangeEnd: Date },
  links: { nutrition: { date: Date } }[] | undefined,
  timezone?: unknown
) {
  if (NUTRITION_DAY_REPORTS.includes(report.type) && links?.length) {
    const days = links.map((link) => link.nutrition.date.getTime())
    return { coveredFrom: new Date(Math.min(...days)), coveredTo: new Date(Math.max(...days)) }
  }
  if (typeof timezone !== 'string' || !timezone) return {}
  return {
    coveredFrom: getUserLocalDate(timezone, report.dateRangeStart),
    coveredTo: getUserLocalDate(timezone, report.dateRangeEnd)
  }
}
