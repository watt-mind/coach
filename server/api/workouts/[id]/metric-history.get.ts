import { workoutCadenceScale } from '../../../../shared/cadence'
import { expandSportTypes, sportFamily } from '../../../../shared/sport-family'
import { hasFtpOfItsSport } from '../../../../shared/workout-support-matrix'
import { getStressScore, getStressScoreUnit } from '../../../../shared/training-load'
import { readWorkoutEnergy } from '../../../../shared/workout-energy'
import { getServerSession } from '../../../utils/session'
import { workoutStreamRepository } from '../../../utils/repositories/workoutStreamRepository'
import { getCanonicalActivityType, storedSportTypes } from '../../../../app/utils/activity-types'

const SESSION_SUMMARY_METRIC_KEYS = new Set([
  'elapsed time',
  'timer time',
  'total distance',
  'total ascent',
  'total descent',
  'total calories',
  'training stress score'
])

const METRIC_HISTORY_WORKOUT_SELECT = {
  id: true,
  date: true,
  title: true,
  type: true,
  source: true,
  durationSec: true,
  distanceMeters: true,
  elevationGain: true,
  averageSpeed: true,
  averageWatts: true,
  maxWatts: true,
  normalizedPower: true,
  weightedAvgWatts: true,
  averageCadence: true,
  maxCadence: true,
  averageHr: true,
  maxHr: true,
  variabilityIndex: true,
  powerHrRatio: true,
  efficiencyFactor: true,
  decoupling: true,
  polarizationIndex: true,
  lrBalance: true,
  strainScore: true,
  hrLoad: true,
  workAboveFtp: true,
  wBalDepletion: true,
  wPrime: true,
  carbsUsed: true,
  ctl: true,
  atl: true,
  ftp: true,
  rpe: true,
  sessionRpe: true,
  feel: true,
  trimp: true,
  avgTemp: true,
  trainingLoad: true,
  tss: true,
  intensity: true,
  calories: true,
  kilojoules: true
} as const

/** The longest period that the modal compares with. A day more, as it counts in the local time zone. */
const PERIOD_MS = 46 * 24 * 60 * 60 * 1000

function normalizeMetricKey(metricKey: string) {
  return metricKey.trim().toLowerCase()
}

function getSessionSummaryValue(workout: any, key: string): number | null {
  const sessionSummary = workout?.streams?.extrasMeta?.sessionSummary
  if (!sessionSummary || typeof sessionSummary !== 'object') return null

  if (key === 'elapsed time') return Number(sessionSummary.totalElapsedTime) || null
  if (key === 'timer time') return Number(sessionSummary.totalTimerTime) || null
  if (key === 'total distance') return Number(sessionSummary.totalDistance) || null
  if (key === 'total ascent') return Number(sessionSummary.totalAscent) || null
  if (key === 'total descent') return Number(sessionSummary.totalDescent) || null
  if (key === 'total calories') return Number(sessionSummary.totalCalories) || null
  if (key === 'training stress score') return Number(sessionSummary.trainingStressScore) || null
  return null
}

/** Like the workout page, from distance and duration, which the athlete can correct. */
function readAverageSpeed(workout: any): number | null {
  const { distanceMeters, durationSec, averageSpeed } = workout
  return distanceMeters > 0 && durationSec > 0
    ? distanceMeters / durationSec
    : (averageSpeed ?? null)
}

function extractMetricValue(workout: any, metricKey: string): number | null {
  const key = normalizeMetricKey(metricKey)

  if (key === 'average power' || key === 'avg power') return workout.averageWatts ?? null
  if (key === 'duration') return workout.durationSec || null
  if (key === 'distance') return workout.distanceMeters || null
  if (key === 'elevation') return workout.elevationGain ?? null
  if (key === 'average pace') {
    // Seconds per kilometer
    const speed = readAverageSpeed(workout)
    return speed ? 1000 / speed : null
  }
  if (key === 'average speed' || key === 'avg speed') return readAverageSpeed(workout)
  if (key === 'max power') return workout.maxWatts ?? null
  if (key === 'normalized power' || key === 'norm power') return workout.normalizedPower ?? null
  if (key === 'weighted avg power') return workout.weightedAvgWatts ?? null
  if (key === 'average cadence' || key === 'avg cadence') return workout.averageCadence ?? null
  if (key === 'max cadence') return workout.maxCadence ?? null
  if (key === 'average hr' || key === 'avg hr') return workout.averageHr ?? null
  if (key === 'max hr') return workout.maxHr ?? null
  if (key === 'variability index' || key === 'variability index (vi)') {
    return workout.variabilityIndex ?? null
  }
  if (key === 'power/hr ratio' || key === 'power hr ratio') return workout.powerHrRatio ?? null
  if (key === 'efficiency factor' || key === 'efficiency factor (ef)') {
    return workout.efficiencyFactor ?? null
  }
  if (key === 'decoupling' || key === 'aerobic decoupling') return workout.decoupling ?? null
  if (key === 'polarization index') return workout.polarizationIndex ?? null
  if (key === 'l/r balance') return workout.lrBalance ?? null
  if (key === 'strain score') return workout.strainScore ?? null
  if (key === 'hr load') return workout.hrLoad ?? null
  if (key === 'work > ftp') return workout.workAboveFtp ?? null
  if (key === "w' bal depletion") return workout.wBalDepletion ?? null
  if (key === "w'") return workout.wPrime ?? null
  if (key === 'carbs used') return workout.carbsUsed ?? null
  if (key === 'ctl (fitness)' || key === 'fitness (ctl)') return workout.ctl ?? null
  if (key === 'atl (fatigue)' || key === 'fatigue (atl)') return workout.atl ?? null
  if (key === 'form (tsb)') {
    return workout.ctl == null || workout.atl == null ? null : workout.ctl - workout.atl
  }
  if (key === 'ftp at time') {
    return hasFtpOfItsSport(workout) ? (workout.ftp ?? null) : null
  }
  if (key === 'rpe') return workout.rpe ?? null
  if (key === 'session rpe') return workout.sessionRpe ?? null
  if (key === 'feel') return workout.feel ?? null
  if (key === 'trimp') return workout.trimp ?? null
  if (key === 'avg temp' || key === 'avg temperature') return workout.avgTemp ?? null
  if (key === 'training load') return workout.trainingLoad || null
  if (key === 'tss (load)' || key === 'tss') {
    // TRIMP is a scale of its own
    return getStressScoreUnit(workout) === 'TRIMP' ? null : getStressScore(workout) || null
  }
  if (key === 'intensity (if)') return workout.intensity ?? null
  if (key === 'calories') return readWorkoutEnergy(workout).calories
  if (key === 'work (kj)') return readWorkoutEnergy(workout).kilojoules

  const sessionSummaryValue = getSessionSummaryValue(workout, key)
  if (sessionSummaryValue !== null) return sessionSummaryValue

  return null
}

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Get metric history',
    description:
      'Returns previous workouts of the same activity type with extracted values for a specific metric.',
    inputSchema: [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' }
      },
      {
        name: 'metricKey',
        in: 'query',
        required: true,
        schema: { type: 'string' }
      },
      {
        name: 'limit',
        in: 'query',
        required: false,
        schema: { type: 'integer' }
      }
    ],
    responses: {
      200: { description: 'Success' },
      401: { description: 'Unauthorized' },
      404: { description: 'Workout not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const workoutId = getRouterParam(event, 'id')
  const query = getQuery(event)
  const metricKey = String(query.metricKey || '').trim()
  const limit = Math.max(3, Math.min(Number(query.limit || 12), 30))

  if (!workoutId) {
    throw createError({ statusCode: 400, message: 'Workout ID is required' })
  }

  if (!metricKey) {
    throw createError({ statusCode: 400, message: 'metricKey is required' })
  }

  const workout = await prisma.workout.findFirst({
    where: {
      id: workoutId,
      userId: (session.user as any).id
    },
    select: { id: true, userId: true, type: true, date: true }
  })

  if (!workout) {
    throw createError({ statusCode: 404, message: 'Workout not found' })
  }

  if (!workout.type) {
    return { metricKey, activityType: null, points: [] }
  }

  // History is implicit: older Strava recordings used the plain type.
  const canonical = getCanonicalActivityType(workout.type)
  const family = sportFamily(canonical)
  const variants = family ? expandSportTypes([family]) : []
  const sports = variants.includes(canonical) ? variants : [canonical]
  // Its own spelling too, in case the lists of the sport do not hold it
  const types = [...new Set([workout.type, ...storedSportTypes(sports)])]
  const where = {
    userId: workout.userId,
    isDuplicate: false,
    type: { in: types },
    id: { not: workout.id }
  }
  // The list shows a few activities, the averages need all of the period
  const [latestRecords, periodRecords] = await Promise.all([
    prisma.workout.findMany({
      where: { ...where, date: { lt: workout.date } },
      orderBy: { date: 'desc' },
      take: limit * 3,
      select: METRIC_HISTORY_WORKOUT_SELECT
    }),
    prisma.workout.findMany({
      where: {
        ...where,
        date: { gte: new Date(workout.date.getTime() - PERIOD_MS), lt: workout.date }
      },
      orderBy: { date: 'desc' },
      select: METRIC_HISTORY_WORKOUT_SELECT
    })
  ])
  const candidateRecords = [
    ...new Map([...latestRecords, ...periodRecords].map((record) => [record.id, record])).values()
  ]

  const needsSessionSummary = SESSION_SUMMARY_METRIC_KEYS.has(normalizeMetricKey(metricKey))
  const extrasMetaByWorkoutId =
    needsSessionSummary && candidateRecords.length > 0
      ? await workoutStreamRepository.findExtrasMetaByWorkoutIds(
          candidateRecords.map((candidate) => candidate.id)
        )
      : new Map()

  const isCadence = normalizeMetricKey(metricKey).includes('cadence')
  const toPoints = (records: typeof candidateRecords) =>
    records.flatMap((record) => {
      const extrasMeta = extrasMetaByWorkoutId.get(record.id)
      const item = { ...record, streams: extrasMeta == null ? null : { extrasMeta } }
      const value = extractMetricValue(item, metricKey)
      if (value === null || value === undefined || !Number.isFinite(Number(value))) return []
      return {
        workoutId: record.id,
        date: record.date,
        title: record.title,
        ...(isCadence && { cadenceScale: workoutCadenceScale(item, Number(value)) }),
        value: Number(value)
      }
    })

  const points = toPoints(latestRecords).slice(0, limit)
  const periodPoints = toPoints(periodRecords).map(
    ({ workoutId: _workoutId, title: _title, ...point }) => point
  )

  return {
    metricKey,
    activityType: workout.type,
    currentDate: workout.date,
    points,
    periodPoints
  }
})
