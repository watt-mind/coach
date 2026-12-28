import { isDeepStrictEqual } from 'node:util'
import type { H3Event } from 'h3'
import { Prisma } from '@prisma/client'
import { z } from 'zod/v3'
import { readinessOutOf } from '../../shared/readiness'
import { impossibleFields } from '../../shared/body-ranges'
import { impossibleWellnessError } from './body-range-errors'
import { requireAuth } from './auth-guard'
import { athleteMetricsService } from './athleteMetricsService'
import { recalculateStressAfterDate } from './calculate-workout-stress'
import { prisma } from './db'
import {
  applyMeasurementCorrections,
  bodyMeasurementService
} from './services/bodyMeasurementService'
import { isRecordedByNow } from './recorded-measurements'
import { isUniqueConflict } from './unique-conflict'
import { athleteEditedFields } from './wellness-edits'
import { resetLaterAnalyses } from './wellness-analysis-reset'
import { getWellnessEventInputs, WELLNESS_ANALYSIS_INPUT_FIELDS } from './wellness'
import { normalizeWellnessFields } from './wellnessNormalization'

export const wellnessPatchSchema = z.object({
  date: z.string().optional(),
  hrv: z.number().nullable().optional(),
  hrvSdnn: z.number().nullable().optional(),
  restingHr: z.number().int().nullable().optional(),
  avgSleepingHr: z.number().int().nullable().optional(),
  sleepSecs: z.number().int().nullable().optional(),
  sleepHours: z.number().nullable().optional(),
  sleepDeepSecs: z.number().int().nullable().optional(),
  sleepRemSecs: z.number().int().nullable().optional(),
  sleepLightSecs: z.number().int().nullable().optional(),
  sleepAwakeSecs: z.number().int().nullable().optional(),
  sleepScore: z.number().int().nullable().optional(),
  sleepQuality: z.number().int().nullable().optional(),
  readiness: z.number().int().nullable().optional(),
  recoveryScore: z.number().int().nullable().optional(),
  soreness: z.number().int().nullable().optional(),
  fatigue: z.number().int().nullable().optional(),
  stress: z.number().int().nullable().optional(),
  mood: z.number().int().nullable().optional(),
  motivation: z.number().int().nullable().optional(),
  weight: z.number().nullable().optional(),
  spO2: z.number().nullable().optional(),
  ctl: z.number().nullable().optional(),
  atl: z.number().nullable().optional(),
  comments: z.string().max(1000).nullable().optional(),
  abdomen: z.number().nullable().optional(),
  bloodGlucose: z.number().nullable().optional(),
  bodyFat: z.number().nullable().optional(),
  diastolic: z.number().int().nullable().optional(),
  hydration: z.string().nullable().optional(),
  hydrationVolume: z.number().nullable().optional(),
  injury: z.string().nullable().optional(),
  lactate: z.number().nullable().optional(),
  menstrualPhase: z.string().nullable().optional(),
  respiration: z.number().nullable().optional(),
  skinTemp: z.number().nullable().optional(),
  restingCaloriesBurned: z.number().int().nullable().optional(),
  activeCaloriesBurned: z.number().int().nullable().optional(),
  totalCaloriesBurned: z.number().int().nullable().optional(),
  steps: z.number().int().nonnegative().nullable().optional(),
  distanceMeters: z.number().nonnegative().nullable().optional(),
  exerciseMinutes: z.number().int().nonnegative().nullable().optional(),
  floors: z.number().int().nonnegative().nullable().optional(),
  systolic: z.number().int().nullable().optional(),
  vo2max: z.number().nullable().optional(),
  tags: z.string().nullable().optional(),
  customMetrics: z.record(z.string(), z.any()).optional()
})

const MAX_WRITE_ATTEMPTS = 5

export async function handleWellnessPatch(
  event: H3Event,
  attempt = 1
): Promise<{ success: boolean; wellness: any }> {
  const user = await requireAuth(event, ['health:write'])
  const param = getRouterParam(event, 'wellnessId') || getRouterParam(event, 'id')

  if (!param) {
    throw createError({
      statusCode: 400,
      message: 'Parameter is required'
    })
  }

  const normalizedBody = normalizeWellnessFields(await readBody(event))
  const result = wellnessPatchSchema.safeParse(normalizedBody)

  if (!result.success) {
    throw createError({
      statusCode: 400,
      message: 'Invalid wellness data',
      data: result.error.issues
    })
  }

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(param)
  let wellness: any

  if (isUuid) {
    wellness = await prisma.wellness.findUnique({
      where: { id: param }
    })
  } else {
    const date = new Date(param)
    if (Number.isNaN(date.getTime())) {
      throw createError({ statusCode: 400, message: 'Invalid date format' })
    }

    wellness = await prisma.wellness.findUnique({
      where: {
        userId_date: {
          userId: user.id,
          date
        }
      }
    })
  }

  if (!wellness || wellness.userId !== user.id) {
    throw createError({
      statusCode: 404,
      message: 'Wellness record not found'
    })
  }

  const body = result.data

  const incomingData: Record<string, any> = {}

  for (const [key, value] of Object.entries(body)) {
    if (value !== undefined && key !== 'date') {
      incomingData[key] = value
    }
  }

  if (body.date !== undefined) {
    const parsedDate = new Date(body.date)
    if (Number.isNaN(parsedDate.getTime())) {
      throw createError({
        statusCode: 400,
        message: 'Invalid date format'
      })
    }

    incomingData.date = new Date(
      Date.UTC(parsedDate.getUTCFullYear(), parsedDate.getUTCMonth(), parsedDate.getUTCDate())
    )
  }

  // The form always sends both sleep durations. When one was edited, the other follows it.
  // It fills in missing hours from the seconds, rounded to a tenth. That is not an edit.
  const shownHours =
    wellness.sleepHours ??
    (wellness.sleepSecs != null ? Math.round(wellness.sleepSecs / 360) / 10 : null)
  if (incomingData.sleepHours !== undefined && incomingData.sleepHours === shownHours) {
    incomingData.sleepHours = wellness.sleepHours
  }
  const isEdited = (key: 'sleepSecs' | 'sleepHours') =>
    incomingData[key] !== undefined && incomingData[key] !== wellness[key]
  const secsEdited = isEdited('sleepSecs')
  if (secsEdited !== isEdited('sleepHours')) {
    const { sleepSecs, sleepHours } = incomingData
    if (secsEdited) {
      incomingData.sleepHours = sleepSecs === null ? null : sleepSecs / 3600
    } else {
      incomingData.sleepSecs = sleepHours === null ? null : Math.round(sleepHours * 3600)
    }
  }

  // Our own form sends only what was changed, as a percentage. So a 7 over a device's 7/10 is an edit
  // to 7%. Other clients may send the stored number back.
  const isRescaledReadiness =
    event.context?.authType === 'session' &&
    incomingData.readiness != null &&
    incomingData.readiness === wellness.readiness &&
    readinessOutOf(wellness.readiness, wellness) === 10

  // The form shows these two as corrected in Measurements, so an edit starts from there.
  const [shown] =
    body.weight !== undefined || body.bodyFat !== undefined || body.date !== undefined
      ? await applyMeasurementCorrections(user.id, [wellness])
      : [wellness]

  // Only the changed custom metrics need to be sent; the others stay as stored.
  if (incomingData.customMetrics) {
    incomingData.customMetrics = {
      ...(wellness.customMetrics as Record<string, unknown> | null),
      ...incomingData.customMetrics
    }
  }

  const updateData: Record<string, any> = {}
  const changes: Record<string, { old: any; new: any }> = {}

  for (const [key, nextValue] of Object.entries(incomingData)) {
    const currentValue = shown[key]

    const isSame =
      key === 'date'
        ? currentValue instanceof Date &&
          nextValue instanceof Date &&
          currentValue.toISOString().slice(0, 10) === nextValue.toISOString().slice(0, 10)
        : key === 'customMetrics'
          ? isDeepStrictEqual(currentValue, nextValue)
          : currentValue === nextValue && !(key === 'readiness' && isRescaledReadiness)

    if (!isSame) {
      updateData[key] = nextValue
      changes[key] = {
        old:
          key === 'date' && currentValue instanceof Date
            ? currentValue.toISOString()
            : currentValue,
        new: key === 'date' && nextValue instanceof Date ? nextValue.toISOString() : nextValue
      }
    }
  }

  // Only what this edit changes: an old odd value may come back with the rest.
  const impossible = impossibleFields(updateData, wellness)
  if (impossible.length > 0) {
    throw impossibleWellnessError(impossible)
  }

  // Clients show the answer in place of the record they read, which has these corrections too.
  const withCorrections = async (record: typeof wellness) =>
    (await applyMeasurementCorrections(user.id, [record]))[0]

  const clearedMetricKeys: Array<'weight' | 'body_fat_pct'> = []
  if (body.weight === null) clearedMetricKeys.push('weight')
  if (body.bodyFat === null) clearedMetricKeys.push('body_fat_pct')

  const changedFields = Object.keys(changes)

  if (changedFields.length === 0) {
    if (clearedMetricKeys.length > 0) {
      await bodyMeasurementService.recordWellnessMetrics(
        user.id,
        { id: wellness.id, date: wellness.date },
        'manual_edit',
        clearedMetricKeys
      )
    }
    return { success: true, wellness: await withCorrections(wellness) }
  }

  const existingHistory = Array.isArray(wellness.history) ? wellness.history : []
  const historyEntry = {
    timestamp: new Date().toISOString(),
    source: 'manual_edit',
    changedFields,
    changes
  }

  // Stored advice no longer describes the record once one of its inputs changes.
  const eventsChanged =
    getWellnessEventInputs(wellness) !== getWellnessEventInputs({ ...wellness, ...updateData })
  const analysisReset =
    changedFields.some((field) => WELLNESS_ANALYSIS_INPUT_FIELDS.includes(field)) || eventsChanged
      ? { aiAnalysisJson: Prisma.DbNull, aiAnalysisStatus: 'NOT_STARTED', aiAnalyzedAt: null }
      : {}

  const write = () =>
    prisma.$transaction(async (tx) => {
      const updated = await tx.wellness.update({
        // An import may have written since the read above; its history must not get lost.
        where: { id: wellness.id, updatedAt: wellness.updatedAt },
        data: {
          ...updateData,
          ...analysisReset,
          lastSource: 'manual_edit',
          history: [...existingHistory, historyEntry]
        }
      })

      if (updateData.date) {
        await tx.bodyMeasurementEntry.updateMany({
          where: {
            userId: user.id,
            sourceRefType: 'wellness',
            sourceRefId: updated.id,
            isDeleted: false
          },
          data: { recordedAt: updated.date }
        })
      }

      await resetLaterAnalyses(
        user.id,
        updateData.date ? [wellness.date, updated.date] : [wellness.date],
        changedFields,
        eventsChanged,
        tx
      )

      // Only what this edit changed is the user's own; the rest may come from a provider.
      await bodyMeasurementService.recordWellnessMetrics(
        user.id,
        {
          id: updated.id,
          date: updated.date,
          weight: updateData.weight,
          bodyFat: updateData.bodyFat
        },
        'manual_edit',
        clearedMetricKeys,
        tx
      )
      return updated
    })

  const isCurrentDay = (recordedAt: Date) =>
    isRecordedByNow({ recordedAt, sourceRefType: 'wellness' }, user.timezone || 'UTC')
  const isMovedAhead =
    updateData.date !== undefined && isCurrentDay(wellness.date) && !isCurrentDay(updateData.date)

  const save = async () => {
    const updated = await write()
    // The weight taken back here may be a synced one that was copied into the profile.
    if (
      (updateData.weight !== undefined || isMovedAhead) &&
      shown.weight != null &&
      !athleteEditedFields(wellness.history, wellness).has('weight')
    ) {
      await athleteMetricsService.releaseSyncedWeight(user.id, shown.weight)
    }
    return updated
  }

  try {
    const changesWeight = updateData.weight !== undefined || updateData.date !== undefined
    const updated = changesWeight
      ? await athleteMetricsService.withFuelingFollowingWeight(user.id, save)
      : await save()

    // The workouts from there on store loads that build on the ones of this day.
    const hasLoads = [wellness.ctl, wellness.atl].some((load) => load != null)
    if ('ctl' in updateData || 'atl' in updateData || (updateData.date && hasLoads)) {
      const from = updated.date < wellness.date ? updated.date : wellness.date
      await recalculateStressAfterDate(user.id, from).catch((error) => {
        console.error('[WellnessPatch] Failed to recalculate training load:', error)
      })
    }

    return {
      success: true,
      wellness: await withCorrections(updated)
    }
  } catch (error) {
    if (isUniqueConflict(error, 'Wellness_userId_date_key', ['userId', 'date'])) {
      throw createError({
        statusCode: 409,
        message: 'A wellness record already exists for that date.'
      })
    }

    if ((error as { code?: string }).code === 'P2025' && attempt < MAX_WRITE_ATTEMPTS) {
      return handleWellnessPatch(event, attempt + 1)
    }

    console.error('Error updating wellness record:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to update wellness record'
    })
  }
}
