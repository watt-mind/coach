import { expandSportTypes } from '../../shared/sport-family'
import { getUserLocalDate } from './date'
import { nutritionRepository } from './repositories/nutritionRepository'
import { workoutRepository } from './repositories/workoutRepository'

/** The calendar days of a report, for records stored per day. */
export function reportDayRange(
  config: { timeframeType?: string; startDate?: string; endDate?: string },
  range: { startDate: Date; endDate: Date },
  timezone: string
) {
  return config.timeframeType === 'range'
    ? { startDate: new Date(config.startDate!), endDate: new Date(config.endDate!) }
    : {
        startDate: getUserLocalDate(timezone, range.startDate),
        endDate: getUserLocalDate(timezone, range.endDate)
      }
}

/** Whether the period of a report holds any of the records it is written from. */
export async function hasReportData(
  userId: string,
  timezone: string,
  report: {
    dataType?: string
    workoutTypes?: string[]
    timeframeType?: string
    count?: number
    startDate?: string
    endDate?: string
    dateRangeStart: Date
    dateRangeEnd: Date
  }
): Promise<boolean> {
  const { dataType, workoutTypes, dateRangeStart, dateRangeEnd } = report
  // "Last N" reaches back as far as it has to.
  const isCount = report.timeframeType === 'count' && Boolean(report.count)

  if (dataType === 'workouts' || dataType === 'both') {
    const workouts = await workoutRepository.getForUser(userId, {
      startDate: isCount ? undefined : dateRangeStart,
      endDate: dateRangeEnd,
      where: workoutTypes?.length ? { type: { in: expandSportTypes(workoutTypes) } } : undefined,
      select: { id: true },
      limit: 1
    })
    if (workouts.length > 0) return true
  }

  if (dataType === 'nutrition' || dataType === 'both') {
    const days = reportDayRange(
      report,
      { startDate: dateRangeStart, endDate: dateRangeEnd },
      timezone
    )
    const nutrition = await nutritionRepository.getForUser(userId, {
      ...days,
      ...(isCount ? { startDate: undefined } : {}),
      // Days that only hold planned targets are no record of what was eaten.
      where: { calories: { gt: 0 } },
      select: { id: true },
      limit: 1
    })
    if (nutrition.length > 0) return true
  }

  return false
}
