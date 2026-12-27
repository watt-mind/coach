import { z } from 'zod/v3'
import { impossibleFields } from '../../../shared/body-ranges'
import { athleteMetricsService } from '../../utils/athleteMetricsService'
import { scheduleStressRecalculation } from '../../utils/calculate-workout-stress'
import { getUserLocalDate, parseIsoDateOrTimestamp } from '../../utils/date'
import { impossibleWellnessError } from '../../utils/body-range-errors'
import { requireAuth } from '../../utils/auth-guard'
import { wellnessRepository } from '../../utils/repositories/wellnessRepository'
import { bodyMeasurementService } from '../../utils/services/bodyMeasurementService'
import { normalizeWellnessFields } from '../../utils/wellnessNormalization'
import { prisma } from '../../utils/db'

const FUELING_UPLOAD_DAYS = 7

const wellnessUploadSchema = z.object({
  date: z.string(), // ISO date or YYYY-MM-DD
  hrv: z.number().optional(),
  hrvSdnn: z.number().optional(),
  restingHr: z.number().int().optional(),
  avgSleepingHr: z.number().int().optional(),
  sleepScore: z.number().int().optional(),
  sleepHours: z.number().optional(),
  sleepSecs: z.number().int().optional(),
  sleepQuality: z.number().int().optional(),
  sleepDeepSecs: z.number().int().optional(),
  sleepRemSecs: z.number().int().optional(),
  sleepLightSecs: z.number().int().optional(),
  sleepAwakeSecs: z.number().int().optional(),
  readiness: z.number().int().optional(),
  recoveryScore: z.number().int().optional(),
  weight: z.number().positive().optional(),
  bodyFat: z.number().optional(),
  abdomen: z.number().optional(),
  bloodGlucose: z.number().optional(),
  skinTemp: z.number().optional(),
  respiration: z.number().optional(),
  spO2: z.number().optional(),
  vo2max: z.number().optional(),
  restingCaloriesBurned: z.number().int().optional(),
  activeCaloriesBurned: z.number().int().optional(),
  totalCaloriesBurned: z.number().int().optional(),
  steps: z.number().int().nonnegative().optional(),
  distanceMeters: z.number().nonnegative().optional(),
  exerciseMinutes: z.number().int().nonnegative().optional(),
  floors: z.number().int().nonnegative().optional(),
  systolic: z.number().int().optional(),
  diastolic: z.number().int().optional(),
  lactate: z.number().optional(),
  hydrationVolume: z.number().optional(),
  ctl: z.number().optional(),
  atl: z.number().optional(),
  stress: z.number().int().optional(),
  mood: z.number().int().optional(),
  motivation: z.number().int().optional(),
  fatigue: z.number().int().optional(),
  soreness: z.number().int().optional(),
  injury: z.string().optional(),
  menstrualPhase: z.string().optional(),
  comments: z.string().optional(),
  rawJson: z.any().optional()
})

defineRouteMeta({
  openAPI: {
    tags: ['Wellness'],
    summary: 'Upload wellness data',
    description: 'Logs or updates wellness metrics for a specific date.',
    security: [{ bearerAuth: [] }],
    requestBody: {
      content: {
        'application/json': {
          schema: {
            $ref: '#/components/schemas/WellnessUpload'
          }
        }
      }
    },
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                data: { type: 'object' }
              }
            }
          }
        }
      },
      400: { description: 'Invalid data' },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' }
    },
    $global: {
      components: {
        schemas: {
          WellnessUpload: {
            type: 'object',
            required: ['date'],
            properties: {
              date: { type: 'string', format: 'date', description: 'YYYY-MM-DD or ISO string' },
              hrv: { type: 'number', description: 'Heart Rate Variability (ms)' },
              hrvSdnn: { type: 'number', description: 'Standard deviation of NN intervals (ms)' },
              restingHr: { type: 'integer', description: 'Resting Heart Rate (bpm)' },
              avgSleepingHr: { type: 'integer', description: 'Average HR during sleep (bpm)' },
              sleepScore: { type: 'integer', description: 'Sleep quality score (1-100)' },
              sleepHours: { type: 'number', description: 'Total sleep duration in hours' },
              sleepSecs: { type: 'integer', description: 'Total sleep duration in seconds' },
              sleepQuality: { type: 'integer', description: 'Subjective sleep quality (1-10)' },
              sleepDeepSecs: { type: 'integer', description: 'Deep sleep duration in seconds' },
              sleepRemSecs: { type: 'integer', description: 'REM sleep duration in seconds' },
              sleepLightSecs: { type: 'integer', description: 'Light sleep duration in seconds' },
              sleepAwakeSecs: {
                type: 'integer',
                description: 'Awake duration during sleep session in seconds'
              },
              readiness: { type: 'integer', description: 'Overall readiness score (1-100)' },
              recoveryScore: { type: 'integer', description: 'Recovery score (1-100)' },
              weight: { type: 'number', description: 'Body weight (kg)' },
              bodyFat: { type: 'number', description: 'Body fat percentage (%)' },
              bloodGlucose: { type: 'number', description: 'Blood glucose levels' },
              skinTemp: { type: 'number', description: 'Skin temperature deviation (Celsius)' },
              respiration: { type: 'number', description: 'Respiratory rate (breaths per min)' },
              spO2: { type: 'number', description: 'Blood oxygen saturation (%)' },
              vo2max: { type: 'number', description: 'Estimated VO2 Max' },
              restingCaloriesBurned: {
                type: 'integer',
                description: 'Resting calories burned for the day (kcal)'
              },
              activeCaloriesBurned: {
                type: 'integer',
                description: 'Active calories burned for the day (kcal)'
              },
              totalCaloriesBurned: {
                type: 'integer',
                description: 'Total calories burned for the day (kcal)'
              },
              steps: { type: 'integer', description: 'Daily step count' },
              distanceMeters: { type: 'number', description: 'Daily activity distance in meters' },
              exerciseMinutes: { type: 'integer', description: 'Daily exercise minutes' },
              floors: { type: 'integer', description: 'Daily floors climbed' },
              systolic: { type: 'integer', description: 'Systolic blood pressure' },
              diastolic: { type: 'integer', description: 'Diastolic blood pressure' },
              ctl: { type: 'number', description: 'Chronic Training Load (Fitness)' },
              atl: { type: 'number', description: 'Acute Training Load (Fatigue)' },
              stress: { type: 'integer', description: 'Subjective stress level (1-10)' },
              mood: { type: 'integer', description: 'Subjective mood level (1-10)' },
              motivation: { type: 'integer', description: 'Subjective motivation (1-10)' },
              fatigue: { type: 'integer', description: 'Subjective fatigue (1-10)' },
              soreness: { type: 'integer', description: 'Subjective soreness (1-10)' },
              comments: { type: 'string', description: 'User notes or journal entry' },
              rawJson: {
                type: 'object',
                description: 'Raw developer data for historical reference'
              }
            }
          }
        }
      }
    }
  }
})

export default defineEventHandler(async (event) => {
  // Check authentication (supports Session, API Key, and OAuth Token)
  const user = await requireAuth(event, ['health:write'])

  const body = normalizeWellnessFields(await readBody(event))
  const result = wellnessUploadSchema.safeParse(body)

  if (!result.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid wellness data',
      data: result.error.issues
    })
  }

  const { date, rawJson, ...data } = normalizeWellnessFields(result.data)

  // Sleep is stored in both units and reads prefer hours, so a correction in one updates the other.
  if (data.sleepHours === undefined && data.sleepSecs !== undefined) {
    data.sleepHours = Math.round((data.sleepSecs / 3600) * 10) / 10
  } else if (data.sleepHours !== undefined && data.sleepSecs === undefined) {
    data.sleepSecs = Math.round(data.sleepHours * 3600)
  }

  let writeSource =
    event.context.authType === 'oauth' ? `oauth:${event.context.oauthAppId}` : 'manual'
  const platformSource =
    rawJson?.source === 'healthkit' || rawJson?.source === 'health_connect'
      ? rawJson.source
      : undefined
  // Without a health platform behind it, an upload from our own app is the athlete's entry.
  let athleteEntry = false
  if (event.context.authType === 'oauth' && event.context.oauthAppId) {
    const app = await prisma.oAuthApp.findUnique({
      where: { id: event.context.oauthAppId },
      select: { isOfficial: true }
    })
    if (app?.isOfficial && platformSource) writeSource = platformSource
    athleteEntry = Boolean(app?.isOfficial) && !rawJson
  }

  // Ensure date is UTC midnight for wellness
  const parsedDate = parseIsoDateOrTimestamp(date)
  if (!parsedDate) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid date' })
  }
  // The read API serializes a calendar day as midnight UTC. Offset-free inputs
  // are wall times, so their date must not depend on the server's time zone.
  const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(date)
  const utcMidnight = /[T ]00:00(?::00(?:\.0+)?)?(?:Z|[+-]00:?00)$/i.test(date)
  const targetDate =
    !hasOffset || utcMidnight
      ? new Date(date.slice(0, 10))
      : getUserLocalDate(user.timezone || 'UTC', parsedDate)

  // A script with an API key writes as 'manual' too, but only the web app is the athlete.
  const isAthlete = athleteEntry || event.context.authType === 'session'
  let impossible = impossibleFields(data)
  // One pressure value on its own has to fit the stored one.
  const isHalfPressure = (data.systolic === undefined) !== (data.diastolic === undefined)
  if (isHalfPressure || (impossible.length > 0 && isAthlete)) {
    const stored = await prisma.wellness.findUnique({
      where: { userId_date: { userId: user.id, date: targetDate } }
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
    const { record } = await wellnessRepository.upsert(
      user.id,
      targetDate,
      { ...data, userId: user.id, date: targetDate, rawJson: rawJson || null },
      { ...data, rawJson: rawJson || null },
      writeSource,
      { ...(athleteEntry ? { athleteEntry } : {}), rejectImpossible: isAthlete }
    )

    // Only measurements sent in this request belong to this source; the merged record
    // also holds values from other sources. A value the athlete cleared stays cleared there.
    await bodyMeasurementService.recordWellnessMetrics(
      user.id,
      {
        id: record.id,
        date: record.date,
        weight: data.weight,
        bodyFat: data.bodyFat,
        rawJson,
        stored: record,
        athleteEntry: isAthlete
      },
      writeSource
    )
    return record
  }

  // A device's first sync sends its history day by day; old days need no new fueling plans each.
  const isOldUpload =
    !isAthlete && Date.now() - targetDate.getTime() > FUELING_UPLOAD_DAYS * 86_400_000
  const record =
    data.weight === undefined || isOldUpload
      ? await save()
      : await athleteMetricsService.withFuelingFollowingWeight(user.id, save)

  // Workouts from that day on store loads that build on these.
  if (data.ctl !== undefined || data.atl !== undefined) {
    await scheduleStressRecalculation(user.id, targetDate)
  }

  return {
    success: true,
    data: record
  }
})
