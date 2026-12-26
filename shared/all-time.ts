/**
 * One meaning of "All time" for the period parameter of the Performance charts: no lower limit.
 * The web sends 3650 for it, as the power curve has always read it.
 */
export function isAllTime(period: unknown): boolean {
  return period === '3650' || period === 'all' || period === 'ALL'
}
