import { addDays } from '../training-stress'
import { rangeDays } from './local-days'

export type ChartGrouping = 'daily' | 'weekly' | 'monthly'

/** A longer range stands for "everything", so it starts with the first data and not with its first day. */
const MAX_LEADING_DAYS = 2 * 366

const dayKey = (day: Date) => day.toISOString().slice(0, 10)

/** The first day of the bucket that a calendar day belongs to. */
export function bucketOf(day: Date, grouping: ChartGrouping) {
  if (grouping === 'daily') return day
  if (grouping === 'monthly') return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1))
  return addDays(day, -((day.getUTCDay() + 6) % 7))
}

function nextBucket(bucket: Date, grouping: ChartGrouping) {
  if (grouping === 'monthly') {
    return new Date(Date.UTC(bucket.getUTCFullYear(), bucket.getUTCMonth() + 1, 1))
  }
  return addDays(bucket, grouping === 'daily' ? 1 : 7)
}

/** Every bucket of the range as sorted day keys, together with the ones that have data. */
export function rangeBuckets(
  dataLabels: string[],
  options: { timeRange: { startDate: Date; endDate: Date }; grouping: ChartGrouping },
  timezones: string[]
) {
  const { startDate, endDate } = options.timeRange
  const days = timezones.map((timezone) => rangeDays(startDate, endDate, timezone))
  const first = new Date(Math.min(...days.map((day) => day.first.getTime())))
  const last = new Date(Math.max(...days.map((day) => day.last.getTime())))
  const labels = new Set(dataLabels)

  const firstData = new Date([...dataLabels].sort()[0]!)
  let bucket = bucketOf(
    first < addDays(last, -MAX_LEADING_DAYS) ? firstData : first,
    options.grouping
  )
  while (bucket <= last) {
    labels.add(dayKey(bucket))
    bucket = nextBucket(bucket, options.grouping)
  }
  return [...labels].sort()
}
