import { refuseWrite } from './write-refusal'
import { tool } from 'ai'
import { parseToolDateRange } from './date-range'
import { z } from 'zod/v3'
import {
  getStressScore,
  getStressScoreUnit,
  getStressScoreFields,
  WORKOUT_LOAD_SELECT
} from '../../../shared/training-load'
import { workoutRepository } from '../repositories/workoutRepository'
import { dispatchTask } from '../task-dispatcher'
import { prisma } from '../../utils/db'
import {
  getStartOfDaysAgoUTC,
  formatDateUTC,
  formatUserDate,
  getUserLocalDate,
  getStartOfLocalDateUTC,
  getEndOfLocalDateUTC
} from '../../utils/date'
import {
  addOpenLoad,
  calculatePMCForDateRange,
  calculateProjectedPMC,
  getCurrentFitnessSummary,
  getInitialPMCValues
} from '../../utils/training-stress'
import { periodOpeningLoads, readExactProviderLoads } from '../../utils/period-loads'
import { PLANNED_LOAD_WHERE } from '../planned-sessions'
import { plannedTss } from '../planned-tss'
import { describeUnknownRaceLoads, loadRaceLoads } from '../plans/race-load'
import type { AiSettings } from '../ai-user-settings'
import { NOT_COMPLETED } from '../plan-logic'
import { createReportWithinAllowance } from '../quotas/report-allowance'

const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format')

const roundToOne = (value: number) => Math.round(value * 10) / 10
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

const addUtcDays = (date: Date, days: number) => new Date(date.getTime() + days * 86_400_000)

const buildForecastSummary = ({
  endDate,
  focusMetric,
  startCtl,
  finalCtl,
  finalTsb,
  predictionsCount
}: {
  endDate: string
  focusMetric?: 'FTP' | 'PeakPower' | 'CTL' | 'TSB' | null
  startCtl: number
  finalCtl: number
  finalTsb: number
  predictionsCount: number
}) => {
  const focusLineMap: Record<string, string> = {
    FTP: `Focus metric: FTP trend is supported by a CTL delta of ${roundToOne(finalCtl - startCtl)}.`,
    PeakPower: `Focus metric: Peak power readiness is tied to fatigue management (TSB ${finalTsb >= 0 ? '+' : ''}${finalTsb}).`,
    CTL: `Focus metric: CTL is projected to move from ${startCtl} to ${finalCtl}.`,
    TSB: `Focus metric: TSB is projected at ${finalTsb >= 0 ? '+' : ''}${finalTsb} by ${endDate}.`
  }

  const trainingPhase =
    finalTsb >= 5
      ? 'a fresher phase'
      : finalTsb >= -10
        ? 'a balanced build phase'
        : 'a heavy load phase'

  return `Projected through ${endDate} (${predictionsCount} days): CTL ${finalCtl}, TSB ${finalTsb >= 0 ? '+' : ''}${finalTsb}, indicating ${trainingPhase}. ${focusMetric ? focusLineMap[focusMetric] : ''}`.trim()
}

export const analysisTools = (userId: string, timezone: string, settings: AiSettings) => ({
  analyze_training_load: tool({
    description:
      'Analyze training load (ATL, CTL, TSB) and progression over a time range up to today. Use this to assess fatigue, fitness, and form. `metrics.start` is the form before the training of the first day and `metrics.end` at the end of the range, so end minus start is the change over the range. Workouts that only have a TRIMP load are totalled apart from TSS. `avg_tss` covers only the workouts with TSS; a null load is unknown, not zero.',
    inputSchema: z.object({
      start_date: isoDateSchema.describe('Start date (YYYY-MM-DD)'),
      end_date: isoDateSchema.optional().describe('End date (YYYY-MM-DD)')
    }),
    execute: async ({ start_date, end_date }) => {
      const range = parseToolDateRange(start_date, end_date)
      if ('error' in range) return range.error
      const firstDay = range.start!
      const today = getUserLocalDate(timezone)
      if (firstDay > today) return { error: 'No data yet for future dates' }
      const requestedEnd = range.end ?? today
      const lastDay = requestedEnd < today ? requestedEnd : today
      const start = getStartOfLocalDateUTC(timezone, start_date)
      // Include workouts entered without a time, which are stored at noon.
      const end = getEndOfLocalDateUTC(timezone, formatDateUTC(lastDay))

      const workouts = await workoutRepository.getForUser(userId, {
        startDate: start,
        endDate: end,
        orderBy: { date: 'asc' },
        select: {
          date: true,
          ...WORKOUT_LOAD_SELECT,
          durationSec: true
        } as any // Cast because repo types might be slightly strict on select vs include
      })

      const trimpWorkouts = workouts.filter((w) => getStressScoreUnit(w) === 'TRIMP')
      const tssWorkouts = workouts.filter((w) => getStressScoreFields(w).tss != null)
      const sumLoad = (list: typeof workouts) => list.reduce((sum, w) => sum + getStressScore(w), 0)
      // Without a measured value the load is unknown, not zero. A period without workouts has none.
      const totalTSS = tssWorkouts.length || !workouts.length ? sumLoad(tssWorkouts) : null
      const withoutLoad = workouts.length - tssWorkouts.length - trimpWorkouts.length

      // The same values as the fitness chart, in the display mode that is saved for it
      const exactProviderLoads = await readExactProviderLoads(userId)
      const loadOptions = { timezone, exactProviderLoads }
      let days: Awaited<ReturnType<typeof calculatePMCForDateRange>> = []
      let opening: { date: Date; ctl: number; atl: number; tsb: number } | undefined
      if (firstDay <= lastDay) {
        const initial = await getInitialPMCValues(userId, firstDay, undefined, loadOptions)
        days = await calculatePMCForDateRange(
          firstDay,
          lastDay,
          userId,
          initial.ctl,
          initial.atl,
          undefined,
          loadOptions
        )
        const before = periodOpeningLoads(initial, days)
        // The end of the day before, unless the first stored values are the start.
        opening = {
          date: 'date' in before ? before.date : addUtcDays(firstDay, -1),
          ctl: before.ctl,
          atl: before.atl,
          tsb: before.ctl - before.atl
        }
      }
      if (days.length && lastDay.getTime() === today.getTime()) {
        const current = await getCurrentFitnessSummary(userId, undefined, {
          adjustForTodayUncompletedPlannedTSS: !exactProviderLoads,
          ...loadOptions
        })
        if (current.day) {
          const { ctl, atl, tsb } = current
          Object.assign(days.at(-1)!, { ctl, atl, tsb })
        } else {
          days = []
        }
      }
      const formOn = (day: typeof opening) =>
        day
          ? {
              date: formatDateUTC(day.date),
              ctl: roundToOne(day.ctl),
              atl: roundToOne(day.atl),
              tsb: roundToOne(day.tsb)
            }
          : null

      return {
        period: { start: start_date, end: end_date ? formatDateUTC(lastDay) : 'now' },
        total_workouts: workouts.length,
        total_tss: totalTSS === null ? null : Math.round(totalTSS),
        // Only when the average leaves some of the workouts out
        ...(tssWorkouts.length < workouts.length && { tss_workouts: tssWorkouts.length }),
        avg_tss: tssWorkouts.length ? Math.round(totalTSS! / tssWorkouts.length) : null,
        ...(withoutLoad > 0 && { workouts_without_load: withoutLoad }),
        ...(trimpWorkouts.length > 0 && {
          trimp_workouts: trimpWorkouts.length,
          total_trimp: Math.round(sumLoad(trimpWorkouts))
        }),
        metrics: { start: formOn(days.length ? opening : undefined), end: formOn(days.at(-1)) }
      }
    }
  }),

  forecast_training_load: tool({
    description:
      'Forecast future CTL, ATL, and TSB over a date range using planned workouts or hypothetical workouts, and optionally highlight FTP/PeakPower outlook.',
    inputSchema: z.object({
      start_date: isoDateSchema.describe('Start date (YYYY-MM-DD)'),
      end_date: isoDateSchema.describe('End date (YYYY-MM-DD)'),
      planned_workouts: z
        .array(
          z.object({
            date: isoDateSchema.describe('Workout date (YYYY-MM-DD)'),
            tss: z.number().min(0).optional().describe('Workout TSS (preferred when known)'),
            type: z
              .string()
              .optional()
              .describe('Workout type (used for TSS estimation if needed)'),
            duration_minutes: z
              .number()
              .positive()
              .optional()
              .describe('Duration in minutes (used for TSS estimation)')
          })
        )
        .optional()
        .describe(
          'Optional hypothetical workouts to simulate instead of current planned workouts. An empty list simulates rest.'
        ),
      focus_metric: z
        .enum(['FTP', 'PeakPower', 'CTL', 'TSB'])
        .optional()
        .describe('Optional metric to highlight in the summary')
    }),
    execute: async ({ start_date, end_date, planned_workouts, focus_metric }) => {
      const range = parseToolDateRange(start_date, end_date)
      if ('error' in range) return range.error

      const startDate = range.start!
      const endDate = range.end!
      const todayDate = getUserLocalDate(timezone)
      // The training between today and a later start shapes the form at that start.
      const simulationStart = startDate < todayDate ? startDate : todayDate
      const exactProviderLoads = await readExactProviderLoads(userId)
      const loadOptions = { timezone, exactProviderLoads }
      const initial = await getInitialPMCValues(userId, simulationStart, undefined, loadOptions)
      const historicalEndDate = endDate < todayDate ? endDate : todayDate

      // Workout.date is a genuine DateTime timestamp (unlike PlannedWorkout.date's
      // @db.Date calendar column below), so the historical query must use the
      // athlete's local-day boundaries rather than the raw UTC-midnight anchors
      // used for calendar-day bookkeeping (startDate/endDate/historicalEndDate).
      const historicalQueryStart = getStartOfLocalDateUTC(timezone, formatDateUTC(simulationStart))
      const historicalQueryEnd = getEndOfLocalDateUTC(timezone, formatDateUTC(historicalEndDate))

      const completedWorkloads = (
        await prisma.workout.findMany({
          where: {
            userId,
            isDuplicate: false,
            date: { gte: historicalQueryStart, lte: historicalQueryEnd }
          },
          select: {
            date: true,
            ...WORKOUT_LOAD_SELECT,
            durationSec: true,
            type: true
          },
          orderBy: { date: 'asc' }
        })
      ).map((workout) => ({
        date: getUserLocalDate(timezone, workout.date),
        tss: getStressScore(workout)
      }))

      const givenWorkloads = (planned_workouts || [])
        .map((workout) => ({
          date: new Date(`${workout.date}T00:00:00Z`),
          tss: plannedTss({ ...workout, durationSec: (workout.duration_minutes ?? 0) * 60 })
        }))
        .filter((workout) => workout.date >= todayDate && workout.date <= endDate)

      // Given workouts replace the calendar from the requested start, or from their own first day.
      // An empty list is a schedule too: rest.
      const calendarEnd = planned_workouts
        ? addUtcDays(
            givenWorkloads.reduce(
              (first, workout) => (workout.date < first ? workout.date : first),
              startDate
            ),
            -1
          )
        : endDate

      // A plan in the past was either done, and counted above, or missed.
      const calendarWorkloads =
        todayDate <= calendarEnd
          ? (
              await prisma.plannedWorkout.findMany({
                where: {
                  userId,
                  date: { gte: todayDate, lte: calendarEnd },
                  ...NOT_COMPLETED,
                  ...PLANNED_LOAD_WHERE,
                  completionStatus: { notIn: ['COMPLETED', 'SKIPPED'] }
                },
                select: {
                  date: true,
                  tss: true,
                  durationSec: true,
                  type: true
                },
                orderBy: { date: 'asc' }
              })
            ).map((workout) => ({
              date: workout.date,
              tss: plannedTss(workout)
            }))
          : []

      // A race without a session on the calendar is no rest day
      const races =
        todayDate <= calendarEnd
          ? await loadRaceLoads(userId, todayDate, calendarEnd, timezone, calendarWorkloads)
          : { workloads: [], unknown: [] }
      const calendarAndRaces = [...calendarWorkloads, ...races.workloads]

      const workloads = [...completedWorkloads, ...calendarAndRaces, ...givenWorkloads]
      // Days that have passed hold what was recorded, as in the fitness chart.
      const yesterday = addUtcDays(todayDate, -1)
      const history =
        simulationStart < todayDate
          ? await calculatePMCForDateRange(
              simulationStart,
              endDate < todayDate ? endDate : yesterday,
              userId,
              initial.ctl,
              initial.atl,
              undefined,
              loadOptions
            )
          : []
      const seed = history.at(-1) ?? initial
      let simulated = [
        ...history,
        ...(endDate >= todayDate
          ? calculateProjectedPMC(todayDate, endDate, seed.ctl, seed.atl, workloads)
          : [])
      ]

      // Today and what follows start from the loads recorded for today, as on the dashboard.
      const openToday = [...calendarAndRaces, ...givenWorkloads].filter(
        (workout) => workout.date.getTime() === todayDate.getTime()
      )
      const current =
        endDate >= todayDate
          ? await getCurrentFitnessSummary(userId, undefined, {
              // Provider loads can include the open sessions of today. They must not count when a
              // session still to come is added here, or when a given schedule replaces today.
              adjustForTodayUncompletedPlannedTSS:
                !exactProviderLoads || openToday.length > 0 || calendarEnd < todayDate,
              ...loadOptions
            })
          : null
      if (current?.day) {
        const { ctl, atl } = addOpenLoad(current, openToday)
        const tomorrow = addUtcDays(todayDate, 1)
        simulated = [
          ...simulated.filter((day) => day.date < todayDate),
          { date: todayDate, ctl, atl, tsb: ctl - atl, tss: 0, workoutCount: 0 },
          ...(endDate >= tomorrow
            ? calculateProjectedPMC(tomorrow, endDate, ctl, atl, workloads)
            : [])
        ]
      }
      const projected = simulated.filter((day) => day.date >= startDate)

      if (projected.length === 0) {
        return {
          predictions: [],
          summary: 'No forecast could be generated for the requested date range.'
        }
      }

      const predictions = projected.map((day) => ({
        date: formatDateUTC(day.date),
        ctl: roundToOne(day.ctl),
        atl: roundToOne(day.atl),
        tsb: roundToOne(day.tsb)
      }))

      const firstPrediction = predictions[0]!
      const finalPrediction = predictions[predictions.length - 1]!
      const ctlDelta = finalPrediction.ctl - firstPrediction.ctl

      const userProfile = await prisma.user.findUnique({
        where: { id: userId },
        select: { ftp: true }
      })

      const strongestRecentWorkout = await prisma.workout.findFirst({
        where: {
          userId,
          isDuplicate: false,
          maxWatts: { not: null },
          date: { gte: getStartOfDaysAgoUTC(timezone, 120) }
        },
        select: {
          maxWatts: true
        },
        orderBy: {
          maxWatts: 'desc'
        }
      })

      const days = Math.max(1, predictions.length)
      const freshnessBias = clamp(finalPrediction.tsb / 8, -2, 3)
      const loadBias = clamp(ctlDelta * 0.45, -6, 10)

      const ftp_forecast =
        userProfile?.ftp && userProfile.ftp > 0
          ? {
              ftp: roundToOne(userProfile.ftp + loadBias + freshnessBias),
              date: finalPrediction.date,
              confidence: roundToOne(
                clamp(
                  0.45 + Math.min(days, 21) / 60 + Math.min(Math.abs(ctlDelta), 8) / 30,
                  0.4,
                  0.9
                )
              )
            }
          : undefined

      const peak_power_forecast =
        strongestRecentWorkout?.maxWatts && strongestRecentWorkout.maxWatts > 0
          ? {
              peak_power: roundToOne(
                strongestRecentWorkout.maxWatts *
                  (1 + clamp(ctlDelta * 0.0015 + finalPrediction.tsb / 500, -0.03, 0.05))
              ),
              date: finalPrediction.date,
              confidence: roundToOne(clamp(0.4 + Math.min(days, 21) / 70, 0.35, 0.85))
            }
          : undefined

      return {
        predictions,
        summary: buildForecastSummary({
          endDate: finalPrediction.date,
          focusMetric: focus_metric,
          startCtl: firstPrediction.ctl,
          finalCtl: finalPrediction.ctl,
          finalTsb: finalPrediction.tsb,
          predictionsCount: predictions.length
        }),
        ...(ftp_forecast ? { ftp_forecast } : {}),
        ...(peak_power_forecast ? { peak_power_forecast } : {}),
        focus_metric: focus_metric || 'CTL',
        ...(races.unknown.length ? { note: describeUnknownRaceLoads(races.unknown) } : {})
      }
    }
  }),

  sync_data: tool({
    description:
      'Sync training and wellness data from all connected services (Strava, Whoop, Intervals.icu, Yazio, etc). Use this when the user says they just finished a workout or their data is out of date.',
    inputSchema: z.object({
      days: z.number().optional().default(3).describe('Number of days to sync back (default 3)')
    }),
    needsApproval: false,
    execute: async ({ days = 3 }) => {
      const startDate = formatUserDate(getStartOfDaysAgoUTC(timezone, days), timezone, 'yyyy-MM-dd')
      const endDate = formatUserDate(new Date(), timezone, 'yyyy-MM-dd')

      try {
        const handle = await dispatchTask(
          'ingest-all',
          { userId, startDate, endDate },
          {
            tags: [`user:${userId}`, 'manual-sync'],
            concurrencyKey: userId
          }
        )
        return {
          success: true,
          run_id: handle.id,
          message: `Data synchronization for the last ${days} days has been started. Poll with get_async_job_status using job_type=trigger_run.`
        }
      } catch (e: any) {
        return { error: `Failed to trigger sync: ${e.message}` }
      }
    }
  }),

  generate_report: tool({
    description:
      'Trigger the generation of a detailed analysis report. Use this when the user wants a structured summary of their progress.',
    inputSchema: z.object({
      type: z
        .enum(
          settings.nutritionTrackingEnabled
            ? ['WEEKLY_TRAINING', 'LAST_3_WORKOUTS', 'LAST_3_NUTRITION', 'WEEKLY_NUTRITION']
            : ['WEEKLY_TRAINING', 'LAST_3_WORKOUTS']
        )
        .describe('The type of report to generate')
    }),
    needsApproval: false,
    execute: async ({ type }) => {
      // Final check in case the model hallucinates a disabled option
      if (type.includes('NUTRITION') && !settings.nutritionTrackingEnabled) {
        return refuseWrite({
          error:
            'Nutrition tracking is currently disabled. Please enable it in your settings to generate nutrition reports.'
        })
      }

      const TEMPLATE_MAP: Record<string, string> = {
        LAST_3_WORKOUTS: '00000000-0000-0000-0000-000000000001',
        WEEKLY_TRAINING: '00000000-0000-0000-0000-000000000002',
        LAST_3_NUTRITION: '00000000-0000-0000-0000-000000000003',
        WEEKLY_NUTRITION: '00000000-0000-0000-0000-000000000004'
      }

      const templateId = TEMPLATE_MAP[type]
      if (!templateId) return refuseWrite({ error: `Invalid report type: ${type}` })

      // Create report record
      const report = await createReportWithinAllowance(
        {
          userId,
          type: type.includes('NUTRITION') ? 'NUTRITION_ANALYSIS' : 'TRAINING_ANALYSIS',
          status: 'PENDING',
          dateRangeStart: getStartOfDaysAgoUTC(timezone, type.includes('WEEKLY') ? 6 : 30),
          dateRangeEnd: new Date(),
          templateId
        },
        'unified_report_generation'
      )

      try {
        await dispatchTask(
          'generate-report',
          { userId, reportId: report.id, templateId, timezone },
          {
            tags: [`user:${userId}`, `report:${report.id}`],
            concurrencyKey: userId
          }
        )
        return {
          success: true,
          report_id: report.id,
          message: `${type.replace('_', ' ')} report generation has started. Poll with get_async_job_status using job_type=report and this report_id.`
        }
      } catch (e: any) {
        // Nothing will ever finish this report.
        await prisma.report.update({ where: { id: report.id }, data: { status: 'FAILED' } })
        return { error: `Failed to trigger report generation: ${e.message}` }
      }
    }
  }),

  create_chart: tool({
    description: 'Generate a chart visualization for the chat UI.',
    inputSchema: z
      .object({
        type: z
          .enum([
            'line',
            'bar',
            'doughnut',
            'radar',
            'scatter',
            'area',
            'stackedBar',
            'bubble',
            'mixed'
          ])
          .describe('Type of chart'),
        title: z.string(),
        labels: z.array(z.string()).optional().default([]).describe('X-axis labels'),
        datasets: z.array(
          z.object({
            label: z.string(),
            type: z.enum(['line', 'bar']).optional(),
            data: z.array(
              z.union([
                z.number(),
                z.object({
                  x: z.number(),
                  y: z.number(),
                  r: z.number().optional()
                })
              ])
            ),
            color: z.string().optional(),
            backgroundColor: z.union([z.string(), z.array(z.string())]).optional(),
            borderColor: z.union([z.string(), z.array(z.string())]).optional(),
            borderWidth: z.number().optional(),
            tension: z.number().optional(),
            fill: z.boolean().optional(),
            pointRadius: z.number().optional(),
            pointHoverRadius: z.number().optional(),
            yAxisID: z.string().optional(),
            borderDash: z.array(z.number()).optional()
          })
        ),
        options: z.record(z.string(), z.any()).optional()
      })
      .superRefine((value, ctx) => {
        const isScatter = value.type === 'scatter'
        const isBubble = value.type === 'bubble'
        const requiresObjectPoints = isScatter || isBubble
        const requiresLabels = !isScatter && !isBubble
        const isMixed = value.type === 'mixed'

        for (const [index, dataset] of value.datasets.entries()) {
          const hasObjectPoints = dataset.data.some(
            (point) => typeof point === 'object' && point !== null
          )
          const hasNumericPoints = dataset.data.some((point) => typeof point === 'number')

          if (requiresObjectPoints) {
            if (hasNumericPoints) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['datasets', index, 'data'],
                message: `${value.type} charts require { x, y } point objects.`
              })
            }
          } else if (hasObjectPoints) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['datasets', index, 'data'],
              message: `${value.type} charts require numeric data points.`
            })
          }

          if (isMixed && dataset.type && dataset.type !== 'line' && dataset.type !== 'bar') {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['datasets', index, 'type'],
              message: 'Mixed chart datasets only support type "line" or "bar".'
            })
          }

          if (
            requiresLabels &&
            value.labels.length > 0 &&
            dataset.data.length !== value.labels.length
          ) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['datasets', index, 'data'],
              message: 'Dataset length must match labels length.'
            })
          }
        }
      }),
    execute: async (args) => {
      return { success: true, ...args }
    }
  })
})
