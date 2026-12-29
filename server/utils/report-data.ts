import { LOGGED_FOOD_WHERE } from '../../shared/nutrition-intake'
import { reportActivityTypes } from '../../app/utils/activity-types'
import { getEndOfDayUTC, getStartOfDaysAgoUTC, getUserLocalDate } from './date'
import { nutritionRepository } from './repositories/nutritionRepository'
import { wellnessRepository } from './repositories/wellnessRepository'
import { workoutRepository } from './repositories/workoutRepository'

/** Report sources that are records of the athlete, unlike goals and settings. */
export const RECORD_ENTITIES = ['workout', 'wellness', 'nutrition']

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

  // The last N nutrition days with their workouts: without such a day there are none.
  if (dataType === 'workouts' || (dataType === 'both' && !isCount)) {
    const workouts = await workoutRepository.getForUser(userId, {
      startDate: isCount ? undefined : dateRangeStart,
      endDate: dateRangeEnd,
      where: workoutTypes?.length
        ? { type: { in: workoutTypes.flatMap(reportActivityTypes) } }
        : undefined,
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
      where: LOGGED_FOOD_WHERE,
      select: { id: true },
      limit: 1
    })
    if (nutrition.length > 0) return true
  }

  return false
}

/** Whether any source of a report template holds a record. True when it reads no records at all. */
export async function hasTemplateData(
  userId: string,
  timezone: string,
  inputConfig: any,
  requestedAt: Date = new Date()
): Promise<boolean> {
  const sources = (Array.isArray(inputConfig?.sources) ? inputConfig.sources : []).filter(
    (source: any) => RECORD_ENTITIES.includes(source.entity)
  )
  if (sources.length === 0) return true

  const today = getUserLocalDate(timezone, requestedAt)
  for (const source of sources) {
    const startDate =
      source.range?.type === 'days'
        ? getStartOfDaysAgoUTC(timezone, source.range.value - 1, requestedAt)
        : undefined
    const days = {
      startDate: startDate && getUserLocalDate(timezone, startDate),
      endDate: today,
      select: { id: true },
      limit: 1
    }
    const types = [source.filter?.type ?? []].flat()
    const records =
      source.entity === 'workout'
        ? await workoutRepository.getForUser(userId, {
            startDate,
            endDate: getEndOfDayUTC(timezone, requestedAt),
            where: types.length ? { type: { in: types.flatMap(reportActivityTypes) } } : undefined,
            select: { id: true },
            limit: 1
          })
        : source.entity === 'wellness'
          ? await wellnessRepository.getForUser(userId, days)
          : await nutritionRepository.getForUser(userId, {
              ...days,
              where: LOGGED_FOOD_WHERE
            })
    if (records.length > 0) return true
  }
  return false
}

/** Whether the sources of a report are records of the athlete and none was found. */
export function isReportContextEmpty(inputConfig: any, context: any): boolean {
  const sources = Array.isArray(inputConfig?.sources) ? inputConfig.sources : []
  const records = sources.filter((source: any) => RECORD_ENTITIES.includes(source.entity))
  return (
    records.length > 0 && records.every((source: any) => !context[source.key || 'data']?.length)
  )
}
