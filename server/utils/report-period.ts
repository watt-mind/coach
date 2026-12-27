/** Report types whose period is nothing but the nutrition days they analyzed. */
export const NUTRITION_DAY_REPORTS = ['LAST_3_NUTRITION', 'LAST_7_NUTRITION']

/**
 * The calendar days a nutrition report covers, from the entries linked to it. The stored date range
 * is a pair of instants, which fall on other days once the athlete's time zone changes.
 */
export function coveredDays(type: string, links: { nutrition: { date: Date } }[] | undefined) {
  if (!NUTRITION_DAY_REPORTS.includes(type) || !links?.length) return {}
  const days = links.map((link) => link.nutrition.date.getTime())
  return { coveredFrom: new Date(Math.min(...days)), coveredTo: new Date(Math.max(...days)) }
}
