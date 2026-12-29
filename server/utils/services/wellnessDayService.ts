import type { Prisma } from '@prisma/client'
import { impossibleFields } from '../../../shared/body-ranges'
import { athleteMetricsService } from '../athleteMetricsService'
import { impossibleWellnessError } from '../body-range-errors'
import { scheduleStressRecalculation } from '../calculate-workout-stress'
import { prisma } from '../db'
import { wellnessRepository, type WellnessUpsertOptions } from '../repositories/wellnessRepository'
import { bodyMeasurementService } from './bodyMeasurementService'

const FUELING_UPLOAD_DAYS = 7

export type WellnessDayValues = Omit<
  Prisma.WellnessUncheckedCreateInput,
  'id' | 'userId' | 'date' | 'rawJson' | 'history' | 'lastSource'
>

/** Stores the given values of a day. The other values of that day stay as they are. */
export async function saveWellnessDay(
  userId: string,
  day: Date,
  values: WellnessDayValues,
  {
    source,
    isAthlete,
    athleteEntry = false,
    rawJson,
    assertCurrent
  }: {
    source: string
    /** The athlete entered the values, so impossible ones are refused instead of left out. */
    isAthlete: boolean
    /** The athlete entered them through a client that writes under another source. */
    athleteEntry?: boolean
    rawJson?: any
    /** See `WellnessUpsertOptions`. */
    assertCurrent?: WellnessUpsertOptions['assertCurrent']
  }
) {
  const data = { ...values }

  // Sleep is stored in both units and reads prefer hours, so a correction in one updates the other.
  if (data.sleepHours == null && data.sleepSecs != null) {
    data.sleepHours = Math.round((data.sleepSecs / 3600) * 10) / 10
  } else if (data.sleepHours != null && data.sleepSecs == null) {
    data.sleepSecs = Math.round(data.sleepHours * 3600)
  }

  let impossible = impossibleFields(data)
  // One pressure value on its own has to fit the stored one.
  const isHalfPressure = (data.systolic === undefined) !== (data.diastolic === undefined)
  if (isHalfPressure || (impossible.length > 0 && isAthlete)) {
    const stored = await prisma.wellness.findUnique({
      where: { userId_date: { userId, date: day } }
    })
    if (isAthlete) {
      impossible = impossibleFields(data, stored)
      if (impossible.length > 0) {
        throw impossibleWellnessError(impossible)
      }
    } else {
      const { systolic, diastolic } = data
      impossible = [
        ...new Set([...impossible, ...impossibleFields({ systolic, diastolic }, stored)])
      ]
    }
  }
  // One odd reading of a device must not stop its sync, so the upload goes on without it.
  Object.assign(data, Object.fromEntries(impossible.map((field) => [field, undefined])))

  const save = async () => {
    let previousCtl: number | null = null
    let previousAtl: number | null = null
    const { record } = await wellnessRepository.upsert(
      userId,
      day,
      { ...data, userId, date: day, rawJson: rawJson || null },
      { ...data, rawJson: rawJson || null },
      source,
      {
        ...(athleteEntry ? { athleteEntry } : {}),
        rejectImpossible: isAthlete,
        assertCurrent(existing) {
          assertCurrent?.(existing)
          // On a retry, compare with the row this write actually replaced.
          previousCtl = existing?.ctl ?? null
          previousAtl = existing?.atl ?? null
        }
      }
    )

    // The day is already saved even if the separate measurement write fails.
    if (
      (data.ctl !== undefined && record.ctl !== previousCtl) ||
      (data.atl !== undefined && record.atl !== previousAtl)
    ) {
      await scheduleStressRecalculation(userId, day)
    }

    // Only measurements sent in this request belong to this source; the merged record
    // also holds values from other sources. A value the athlete cleared stays cleared there.
    await bodyMeasurementService.recordWellnessMetrics(
      userId,
      {
        id: record.id,
        date: record.date,
        weight: data.weight,
        bodyFat: data.bodyFat,
        rawJson,
        stored: record,
        athleteEntry: isAthlete
      },
      source
    )
    return record
  }

  // A device's first sync sends its history day by day; old days need no new fueling plans each.
  const isOldUpload = !isAthlete && Date.now() - day.getTime() > FUELING_UPLOAD_DAYS * 86_400_000
  return data.weight === undefined || isOldUpload
    ? save()
    : athleteMetricsService.withFuelingFollowingWeight(userId, save)
}
