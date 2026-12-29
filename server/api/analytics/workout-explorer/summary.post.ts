import { readAverageSpeed } from '../../../../shared/units'
import { z } from 'zod/v3'
import { zoneColorNames, type ChartColor } from '#shared/colors/chart-color'
import { requireAuth } from '../../../utils/auth-guard'
import { getAnalyticsViewer } from '../../../utils/acting-as-athlete'
import { assertSingleWorkoutAccess } from '../../../utils/analyticsScope'
import { prisma } from '../../../utils/db'
import {
  attachStreamToWorkout,
  type WorkoutStreamSeriesField
} from '../../../utils/repositories/workoutStreamRepository'
import { calculateSegmentSummary, findRangeIndices } from '../../../utils/analytics/segment-summary'
import { MMP_DURATIONS } from '../../../utils/analytics/virtual-streams'
import { percentCompleteAxis } from '../../../utils/analytics/percent-complete'
import { workoutCadence } from '../../../../shared/cadence'
import { measuredPower } from '../../../../shared/power-gaps'
import { isPlausibleHeartRate } from '../../../utils/stream-plausibility'
import { calculateBestPowers } from '../../../utils/analytics/best-power'
import {
  getStressScoreFields,
  WORKOUT_LOAD_SELECT,
  type WorkoutLoad
} from '../../../../shared/training-load'
import {
  averageByTime,
  calculateAerobicDecoupling,
  calculateCoastingStats,
  calculateHeartRateRecovery,
  detectSurgesAndFades,
  halfTimeIndex,
  sampleCoverageSeconds
} from '../../../utils/interval-detection'
import {
  allowedWorkoutExplorerSummaryMetrics,
  normalizeWorkoutMetricValue,
  workoutExplorerMetricLabels
} from '../../../utils/workoutExplorer'
import { findWorkoutFtp } from '../../../utils/workout-ftp'

const schema = z.object({
  analysis: z.object({
    type: z.literal('single_workout'),
    mode: z.literal('summary'),
    workoutId: z.string().min(1)
  }),
  summaryType: z.enum(['metrics', 'zones', 'advanced']).optional(),
  metrics: z.array(z.object({ field: z.string() })).default([]),
  zoneType: z.enum(['power', 'hr']).optional(),
  advancedMode: z
    .enum([
      'half_split_power_hr',
      'surge_cost_profile',
      'coasting_breakdown',
      'session_signature_radar',
      'mmp_curve'
    ])
    .optional(),
  visualType: z.enum(['bar', 'line', 'combo', 'radar', 'scatter']).optional(),
  range: z
    .object({
      start: z.number(),
      end: z.number(),
      alignment: z.enum(['elapsed_time', 'distance', 'percent_complete']).default('elapsed_time')
    })
    .nullable()
    .optional()
})

function toNumberArray(stream: unknown): number[] {
  if (!Array.isArray(stream)) return []
  return stream.map((value) => {
    const numeric = Number(value)
    return Number.isNaN(numeric) ? 0 : numeric
  })
}

function sliceStream<T>(stream: T[], startIdx: number, endIdx: number) {
  return stream.slice(startIdx, endIdx + 1)
}

function clampScore(value: number) {
  return Math.max(0, Math.min(100, Math.round(value)))
}

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const body = await readBody(event)
  const result = schema.safeParse(body)

  if (!result.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid workout explorer summary configuration',
      data: result.error.issues
    })
  }

  const { analysis, metrics, visualType, summaryType, zoneType, range, advancedMode } = result.data
  const workoutId = await assertSingleWorkoutAccess(
    getAnalyticsViewer(user.id, event.context?.session),
    analysis.workoutId
  )

  // Zones and FTP are the workout owner's, not those of the coach viewing it.
  const owner = await prisma.workout.findUnique({
    where: { id: workoutId },
    select: { userId: true, type: true, source: true, averageCadence: true, maxCadence: true }
  })
  if (!owner) {
    throw createError({ statusCode: 404, statusMessage: 'Workout not found' })
  }
  const ownerId = owner.userId

  if (summaryType === 'zones') {
    if (!zoneType) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Zone summary requires a zone type'
      })
    }

    let zoneDistribution: any
    if (range) {
      const segment = await calculateSegmentSummary(ownerId, workoutId, range)
      zoneDistribution =
        zoneType === 'hr' ? segment.zoneDistribution?.hr : segment.zoneDistribution?.power
    } else {
      const { calculateZoneDistribution } = await import('../../../utils/training-metrics')
      const distribution = await calculateZoneDistribution([workoutId], ownerId, prisma)
      zoneDistribution = zoneType === 'hr' ? distribution.hr : distribution.power
    }

    if (!zoneDistribution || zoneDistribution.zones.length === 0) {
      return {
        labels: [],
        datasets: [],
        unsupportedReason: `No ${zoneType === 'hr' ? 'heart-rate' : 'power'} zone data was available for this workout.`
      }
    }

    const zoneColors: ChartColor[] = zoneDistribution.zones.map(
      (_: any, i: number) => zoneColorNames[i] ?? zoneColorNames.at(-1)
    )

    return {
      labels: zoneDistribution.zones.map((zone: any) => zone.name),
      datasets: [
        {
          label: zoneType === 'hr' ? 'Heart Rate Zone Time' : 'Power Zone Time',
          type: visualType || 'bar',
          data: zoneDistribution.zones.map((zone: any) => Number(zone.percentage.toFixed(1))),
          borderColor: zoneColors,
          borderWidth: 1.5
        }
      ],
      annotations: []
    }
  }

  if (summaryType === 'advanced') {
    if (!advancedMode) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Advanced workout summary requires an advanced mode'
      })
    }

    const requiredSeries = new Set<WorkoutStreamSeriesField>(['time', 'watts', 'extrasMeta'])
    if (range?.alignment === 'distance') requiredSeries.add('distance')
    if (advancedMode === 'half_split_power_hr') {
      requiredSeries.add('heartrate')
    } else if (advancedMode === 'coasting_breakdown') {
      requiredSeries.add('cadence')
      requiredSeries.add('velocity')
    } else if (advancedMode === 'session_signature_radar') {
      requiredSeries.add('heartrate')
      requiredSeries.add('cadence')
      requiredSeries.add('velocity')
    }

    const workoutRecord = await prisma.workout.findFirst({
      where: { id: workoutId, userId: ownerId },
      select: {
        id: true,
        type: true,
        date: true,
        source: true,
        ftp: true,
        averageWatts: true,
        normalizedPower: true,
        averageHr: true,
        efficiencyFactor: true,
        powerHrRatio: true,
        variabilityIndex: true,
        decoupling: true,
        workAboveFtp: true
      }
    })

    const workout = workoutRecord
      ? await attachStreamToWorkout(workoutRecord, { series: [...requiredSeries] })
      : null

    if (!workout || !workout.streams) {
      return {
        labels: [],
        datasets: [],
        unsupportedReason: 'Advanced summary requires stream data for this workout.'
      }
    }

    const time = toNumberArray(workout.streams.time)
    const distance = toNumberArray(workout.streams.distance)
    const watts = toNumberArray(workout.streams.watts)
    const heartrate = toNumberArray(workout.streams.heartrate).map((bpm) =>
      isPlausibleHeartRate(bpm) ? bpm : 0
    )
    const cadence = toNumberArray(workout.streams.cadence)
    const velocity = toNumberArray(workout.streams.velocity)

    let alignmentStream: number[]
    if (range?.alignment === 'percent_complete') {
      alignmentStream = percentCompleteAxis(time)
    } else {
      alignmentStream = range?.alignment === 'distance' ? distance : time
    }
    const { startIdx, endIdx } = range
      ? (findRangeIndices(alignmentStream, range.start, range.end) ?? { startIdx: 0, endIdx: 0 })
      : { startIdx: 0, endIdx: Math.max(0, alignmentStream.length - 1) }

    if (startIdx >= endIdx) {
      return {
        labels: [],
        datasets: [],
        unsupportedReason: 'The selected segment is too small to summarize.'
      }
    }

    const slicedTime = sliceStream(time, startIdx, endIdx)
    const slicedWatts = sliceStream(watts, startIdx, endIdx)
    const slicedHr = sliceStream(heartrate, startIdx, endIdx)
    const slicedCadence = sliceStream(cadence, startIdx, endIdx)
    const slicedVelocity = sliceStream(velocity, startIdx, endIdx)

    if (advancedMode === 'mmp_curve') {
      if (slicedWatts.length === 0 || slicedTime.length === 0) {
        return {
          labels: [],
          datasets: [],
          unsupportedReason: 'No power stream data available to compute the MMP curve.'
        }
      }

      const ftp = await findWorkoutFtp(ownerId, workout)

      const bests = calculateBestPowers(slicedWatts, slicedTime, MMP_DURATIONS)
      const mmpPoints = MMP_DURATIONS.map((x, i) => ({ x, y: bests[i]! })).filter(
        (point) => point.y > 0
      )
      if (mmpPoints.length === 0) {
        return {
          labels: [],
          datasets: [],
          unsupportedReason: 'Insufficient power data to compute the MMP curve.'
        }
      }

      const annotations: any[] = ftp
        ? [
            {
              type: 'line',
              scaleID: 'y',
              value: ftp,
              label: `FTP ${ftp}W`,
              borderColor: 'amber',
              borderDash: [6, 4]
            }
          ]
        : []

      return {
        labels: [],
        datasets: [
          {
            label: 'Mean Maximal Power',
            type: 'scatter',
            data: mmpPoints,
            showLine: true,
            color: 'blue',
            borderColor: 'blue',
            pointRadius: 3,
            fill: 'origin'
          }
        ],
        annotations
      }
    }

    if (advancedMode === 'half_split_power_hr') {
      const seconds = sampleCoverageSeconds(slicedTime)
      const midpoint = halfTimeIndex(seconds)
      if (midpoint < 1) {
        return {
          labels: [],
          datasets: [],
          unsupportedReason: 'This workout needs more stream data for a half-split durability view.'
        }
      }

      const firstHalf = (values: number[]) =>
        averageByTime(values.slice(0, midpoint), seconds.slice(0, midpoint))
      const secondHalf = (values: number[]) =>
        averageByTime(values.slice(midpoint), seconds.slice(midpoint))
      // The stored power holds zeros while the meter was off
      const powerReadings = sliceStream(
        measuredPower(workout.streams).map((value, i) => (value === null ? NaN : watts[i]!)),
        startIdx,
        endIdx
      )
      const firstPower = firstHalf(powerReadings)
      const secondPower = secondHalf(powerReadings)
      // 0 means the sensor sent no reading
      const hrReadings = slicedHr.map((bpm) => (bpm > 0 ? bpm : NaN))
      const firstHr = firstHalf(hrReadings)
      const secondHr = secondHalf(hrReadings)
      const splitDecoupling = calculateAerobicDecoupling(slicedTime, slicedWatts, slicedHr)

      return {
        labels: ['First Half', 'Second Half'],
        datasets: [
          {
            label: 'Avg Power',
            type: 'bar',
            data: [firstPower, secondPower]
          },
          {
            label: 'Avg HR',
            type: 'line',
            data: [firstHr, secondHr],
            yAxisID: 'y1'
          }
        ],
        annotations:
          splitDecoupling !== null
            ? [
                {
                  type: 'line',
                  scaleID: 'y',
                  value: Math.max(firstPower || 0, secondPower || 0),
                  label: `Decoupling ${(splitDecoupling * 100).toFixed(1)}%`,
                  borderColor: 'amber',
                  borderDash: [4, 4]
                }
              ]
            : []
      }
    }

    if (advancedMode === 'surge_cost_profile') {
      const ftp = await findWorkoutFtp(ownerId, workout)
      if (!ftp) {
        return {
          labels: [],
          datasets: [],
          unsupportedReason: 'Set an FTP to see surges.'
        }
      }
      const surges = detectSurgesAndFades(slicedTime, slicedWatts, ftp).slice(0, 6)

      if (surges.length === 0) {
        return {
          labels: [],
          datasets: [],
          unsupportedReason: 'No sustained surge events were detected in this workout.'
        }
      }

      return {
        labels: surges.map((_, index) => `Surge ${index + 1}`),
        datasets: [
          {
            label: 'Surge Power',
            type: 'bar',
            data: surges.map((surge) => surge.avg_power)
          },
          {
            label: 'Recovery Cost',
            type: 'line',
            yAxisID: 'y',
            data: surges.map((surge) => surge.cost_avg_power)
          }
        ],
        annotations: []
      }
    }

    // Coasting shows in the cadence, or without a cadence sensor in the power. Without power,
    // speed is needed to tell it from standing still.
    // The whole recording tells which sensors there were: a segment can be all zeros. Empty
    // samples are not readings.
    const rawStreams = workout.streams
    const hasSensor = (values: number[], raw: unknown) =>
      values.some((value) => value > 0) &&
      (raw as unknown[]).slice(startIdx, endIdx + 1).some((value) => value != null)
    const powerReadings = measuredPower(rawStreams)
    const hasPower = hasSensor(watts, powerReadings)
    const hasCadence = hasSensor(cadence, rawStreams.cadence)
    const measuredWatts = hasPower ? sliceStream(powerReadings, startIdx, endIdx) : []
    const canTellCoasting = hasPower || (hasCadence && slicedVelocity.length > 0)

    if (advancedMode === 'coasting_breakdown') {
      if (!canTellCoasting) {
        return {
          labels: [],
          datasets: [],
          unsupportedReason: 'Coasting needs power data, or cadence and speed data.'
        }
      }
      const coasting = calculateCoastingStats(
        slicedTime,
        measuredWatts,
        slicedCadence,
        slicedVelocity,
        hasCadence
      )
      const coastingPct = Number(coasting.percentTime.toFixed(1))
      const pedalingPct = Math.max(0, Number((100 - coastingPct).toFixed(1)))

      return {
        labels: ['Pedaling', 'Coasting'],
        datasets: [
          {
            label: '% of Time',
            type: 'bar',
            data: [pedalingPct, coastingPct]
          }
        ],
        annotations: [
          {
            type: 'line',
            scaleID: 'y',
            value: coastingPct,
            label: `${coasting.eventCount} micro-rest events`,
            borderColor: 'gray',
            borderDash: [6, 6]
          }
        ]
      }
    }

    // A score whose inputs were not recorded is unknown, not perfect or zero.
    const hrRecovery = hasSensor(heartrate, rawStreams.heartrate)
      ? calculateHeartRateRecovery(slicedTime, slicedHr)
      : null
    const coasting = calculateCoastingStats(
      slicedTime,
      measuredWatts,
      slicedCadence,
      slicedVelocity,
      hasCadence
    )
    const decoupling = calculateAerobicDecoupling(slicedTime, slicedWatts, slicedHr)
    const durabilityScore =
      decoupling === null ? null : clampScore(100 - Math.max(0, decoupling * 900))
    const controlScore = workout.variabilityIndex
      ? clampScore(100 - Math.max(0, (workout.variabilityIndex - 1) * 220))
      : null
    const powerPerBeat =
      workout.powerHrRatio ||
      workout.efficiencyFactor ||
      (workout.averageWatts && workout.averageHr ? workout.averageWatts / workout.averageHr : null)
    const efficiencyScore = powerPerBeat ? clampScore(Math.max(0, (powerPerBeat - 1.1) * 90)) : null
    const surplus =
      workout.normalizedPower && workout.averageWatts
        ? (workout.normalizedPower / Math.max(1, workout.averageWatts) - 1) * 120
        : null
    const punchScore =
      workout.workAboveFtp == null && surplus === null
        ? null
        : // Stored in joules; 20 kJ, about what an athlete has above FTP, fills the score.
          clampScore((workout.workAboveFtp || 0) / 200 + (surplus ?? 0))
    const recoveryScore = hrRecovery ? clampScore((hrRecovery.drops || 0) * 2.5) : null
    const pedalingScore = canTellCoasting ? clampScore(100 - coasting.percentTime * 2.4) : null

    return {
      labels: ['Control', 'Durability', 'Efficiency', 'Punch', 'Recovery', 'Pedaling'],
      datasets: [
        {
          label: 'Session Signature',
          type: 'line',
          data: [
            controlScore,
            durabilityScore,
            efficiencyScore,
            punchScore,
            recoveryScore,
            pedalingScore
          ]
        }
      ],
      annotations: []
    }
  }

  const metricFields = metrics.map((metric) => metric.field)
  if (metricFields.length === 0) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Metric summary requires at least one metric'
    })
  }
  for (const field of metricFields) {
    if (!allowedWorkoutExplorerSummaryMetrics.has(field)) {
      throw createError({
        statusCode: 400,
        statusMessage: `Unsupported workout explorer metric: ${field}`
      })
    }
  }

  const workout = range
    ? await calculateSegmentSummary(ownerId, workoutId, range)
    : await prisma.workout.findFirst({
        where: { id: workoutId, userId: ownerId },
        select: {
          id: true,
          ...WORKOUT_LOAD_SELECT,
          kilojoules: true,
          calories: true,
          elevationGain: true,
          averageWatts: true,
          maxWatts: true,
          normalizedPower: true,
          averageHr: true,
          maxHr: true,
          averageCadence: true,
          averageSpeed: true,
          intensity: true,
          efficiencyFactor: true,
          decoupling: true,
          powerHrRatio: true,
          variabilityIndex: true,
          durationSec: true,
          elapsedTimeSec: true,
          distanceMeters: true,
          workAboveFtp: true
        }
      })

  if (!workout) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Workout not found'
    })
  }

  return {
    labels: ['Workout'],
    datasets: metricFields.map((field) => ({
      label: workoutExplorerMetricLabels[field] || field,
      type: visualType || 'bar',
      data: [
        normalizeWorkoutMetricValue(
          field,
          // A segment comes with its cadence already converted
          field === 'averageSpeed' && !range
            ? readAverageSpeed(workout)
            : field === 'averageCadence' && !range
              ? workoutCadence(owner, (workout as any)[field])
              : field === 'tss' && !range
                ? getStressScoreFields(workout as WorkoutLoad).tss
                : (workout as any)[field]
        )
      ]
    })),
    annotations: []
  }
})
