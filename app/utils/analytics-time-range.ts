interface AnalyticsTimeRange {
  type?: string
  value?: string
  startDate?: string
  endDate?: string
}

interface ResolvedTimeRange {
  startDate?: string
  endDate?: string
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Turn a widget's time range into the first and last calendar day, as UTC midnight to the last
 * millisecond of a UTC day; the server reads them as days of the athlete's calendar.
 * `today` is the athlete's current day at UTC midnight.
 */
export function resolveAnalyticsTimeRange(
  timeRange: AnalyticsTimeRange | null | undefined,
  today: Date
): ResolvedTimeRange {
  const endDate = new Date(today.getTime() + DAY_MS - 1).toISOString()

  // Charts saved by older versions of the builder store year to date as a rolling range
  if (timeRange?.type === 'ytd' || timeRange?.value === 'ytd') {
    return { startDate: new Date(Date.UTC(today.getUTCFullYear(), 0, 1)).toISOString(), endDate }
  }

  if (timeRange?.type === 'rolling') {
    // Today is one of the days
    const days = parseInt(timeRange.value || '', 10) || 30
    return { startDate: new Date(today.getTime() - (days - 1) * DAY_MS).toISOString(), endDate }
  }

  return { startDate: timeRange?.startDate, endDate: timeRange?.endDate }
}

/** The same moment `months` earlier; a day that the month lacks becomes its last one. */
function monthsBefore(date: Date, months: number, isEnd: boolean) {
  const lastDayOf = (year: number, month: number) =>
    new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const year = date.getUTCFullYear()
  const month = date.getUTCMonth()
  const target = new Date(date)
  target.setUTCFullYear(year, month - months, 1)
  const length = lastDayOf(target.getUTCFullYear(), target.getUTCMonth())
  // A range that ends with its month still does so a month earlier
  const isMonthEnd = isEnd && date.getUTCDate() === lastDayOf(year, month)
  target.setUTCDate(isMonthEnd ? length : Math.min(date.getUTCDate(), length))
  return target
}

/**
 * The range of the same length that ends right before this one. Weekly and monthly charts compare
 * bucket by bucket, so theirs is moved back by whole weeks or months and has as many buckets.
 */
export function resolvePreviousTimeRange(current: ResolvedTimeRange, grouping?: string) {
  if (!current.startDate || !current.endDate) return null

  const start = new Date(current.startDate)
  const end = new Date(current.endDate)
  const span = end.getTime() - start.getTime()
  let previous = [start.getTime() - 1 - span, start.getTime() - 1]

  if (grouping === 'weekly') {
    const shift = Math.ceil((span + 1) / (7 * DAY_MS)) * 7 * DAY_MS
    previous = [start.getTime() - shift, end.getTime() - shift]
  } else if (grouping === 'monthly') {
    const firstDay = new Date(start).setUTCHours(0, 0, 0, 0)
    let months = 1
    while (monthsBefore(end, months, true).getTime() >= firstDay) months++
    previous = [
      monthsBefore(start, months, false).getTime(),
      monthsBefore(end, months, true).getTime()
    ]
  }

  return {
    startDate: new Date(previous[0]!).toISOString(),
    endDate: new Date(previous[1]!).toISOString()
  }
}

/** The number of days, weeks or months between the start of a range and a bucket's first day. */
function bucketOffset(bucket: string, rangeStart: string, grouping: string) {
  const day = new Date(bucket)
  const start = new Date(rangeStart)
  start.setUTCHours(0, 0, 0, 0)
  if (grouping === 'monthly') {
    return (
      (day.getUTCFullYear() - start.getUTCFullYear()) * 12 + day.getUTCMonth() - start.getUTCMonth()
    )
  }
  if (grouping === 'weekly') start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7))
  return Math.round((day.getTime() - start.getTime()) / DAY_MS / (grouping === 'weekly' ? 7 : 1))
}

/**
 * Puts the values of the previous period under the labels of the current one: the third week of
 * one under the third week of the other. Points with their own x value and charts without a
 * grouping are already in place.
 */
export function alignPreviousPeriod<T>(
  data: T[],
  previous: { labels?: string[]; startDate: string },
  current: { labels?: string[]; startDate?: string },
  grouping?: string
): Array<T | null> {
  const { labels, startDate } = current
  if (!labels?.length || !previous.labels?.length || !startDate || !grouping) return data

  const byOffset = new Map(
    previous.labels.map((label, index) => [
      bucketOffset(label, previous.startDate, grouping),
      data[index] ?? null
    ])
  )
  return labels.map((label) => byOffset.get(bucketOffset(label, startDate, grouping)) ?? null)
}
