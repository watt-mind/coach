import { Prisma, type Workout } from '@prisma/client'
import { prisma } from '../db'
import { teamRepository } from './teamRepository'
import { LOAD_FIELDS, queryLoadSeries } from '../analytics/pmc-series'
import { rangeDays, timestampRange, usableTimezone } from '../analytics/local-days'
import { formatUserDate } from '../date'
import { rangeBuckets } from '../analytics/chart-buckets'
import { wellnessFieldSql, wellnessTableSql } from '../analytics/wellness-values'
import { workoutTssSql } from '../workout-load-sql'
import {
  getStressScoreFields,
  WORKOUT_LOAD_SELECT,
  withTssOrigin
} from '../../../shared/training-load'

export interface AnalyticsQueryOptions {
  source: 'workouts' | 'wellness' | 'nutrition'
  visualType?: 'line' | 'bar' | 'combo' | 'stackedBar' | 'scatter' | 'horizontalBar' | 'heatmap'
  scope: {
    target: 'self' | 'athlete' | 'athletes' | 'athlete_group' | 'team'
    targetId?: string
    targetIds?: string[]
  }
  timeRange: {
    startDate: Date
    endDate: Date
  }
  grouping: 'daily' | 'weekly' | 'monthly'
  comparison?: {
    type: 'workouts'
    mode: 'summary' | 'stream' | 'interval'
    workoutIds: string[]
    alignment?: 'elapsed_time' | 'distance' | 'percent_complete' | 'lap_index'
    field?: string
  }
  xAxis?: {
    type: 'entity_label'
    sort?: 'selected_order' | 'chronological' | 'metric_desc'
    sortMetricField?: string
  }
  metrics: Array<{
    field: string
    aggregation: 'sum' | 'avg' | 'max' | 'min' | 'count'
  }>
  filters?: Array<{
    field: string
    operator: 'equals' | 'in' | 'gt' | 'lt'
    value: any
  }>
}

type ComparisonWorkout = Pick<
  Workout,
  | 'id'
  | 'userId'
  | 'date'
  | 'title'
  | 'type'
  | 'durationSec'
  | 'distanceMeters'
  | 'averageWatts'
  | 'normalizedPower'
  | 'averageHr'
  | 'tss'
  | 'intensity'
  | 'calories'
  | 'trainingLoad'
  | 'efficiencyFactor'
  | 'decoupling'
  | 'powerHrRatio'
  | 'elapsedTimeSec'
  | 'kilojoules'
  | 'variabilityIndex'
  | 'trimp'
  | 'hrLoad'
  | 'workAboveFtp'
  | 'customMetrics'
>

const standardFieldsBySource: Record<AnalyticsQueryOptions['source'], Set<string>> = {
  workouts: new Set([
    'durationSec',
    'tss',
    'averageWatts',
    'averageHr',
    'distanceMeters',
    'intensity',
    'calories',
    'normalizedPower',
    'trainingLoad',
    'efficiencyFactor',
    'decoupling',
    'powerHrRatio',
    'elapsedTimeSec',
    'kilojoules',
    'variabilityIndex',
    'trimp',
    'hrLoad',
    'workAboveFtp'
  ]),
  wellness: new Set([
    'hrv',
    'restingHr',
    'sleepHours',
    'sleepScore',
    'weight',
    'ctl',
    'atl',
    'tsb',
    'recoveryScore',
    'readiness'
  ]),
  nutrition: new Set([
    'calories',
    'protein',
    'carbs',
    'fat',
    'fiber',
    'sugar',
    'caloriesGoal',
    'proteinGoal',
    'carbsGoal',
    'fatGoal',
    'waterMl',
    'overallScore',
    'macroBalanceScore',
    'qualityScore',
    'adherenceScore',
    'hydrationScore',
    'startingGlycogenPercentage',
    'startingFluidDeficit',
    'endingGlycogenPercentage',
    'endingFluidDeficit'
  ])
}

const comparisonMetricLabels: Record<string, string> = {
  tss: 'TSS',
  trainingLoad: 'Training Load',
  durationSec: 'Duration',
  elapsedTimeSec: 'Elapsed Time',
  distanceMeters: 'Distance',
  averageWatts: 'Average Power',
  normalizedPower: 'Normalized Power',
  averageHr: 'Average HR',
  calories: 'Calories',
  intensity: 'Intensity',
  kilojoules: 'Kilojoules',
  efficiencyFactor: 'Efficiency Factor',
  decoupling: 'Decoupling',
  powerHrRatio: 'Power / HR Ratio',
  variabilityIndex: 'Variability Index',
  trimp: 'TRIMP',
  hrLoad: 'HR Load',
  workAboveFtp: 'Work Above FTP',
  hrv: 'HRV',
  restingHr: 'Resting HR',
  sleepHours: 'Sleep Hours',
  sleepScore: 'Sleep Score',
  weight: 'Weight',
  ctl: 'Fitness (CTL)',
  atl: 'Fatigue (ATL)',
  tsb: 'Form (TSB)',
  recoveryScore: 'Recovery Score',
  readiness: 'Readiness',
  protein: 'Protein',
  carbs: 'Carbs',
  fat: 'Fat',
  fiber: 'Fiber',
  sugar: 'Sugar',
  caloriesGoal: 'Calorie Goal',
  proteinGoal: 'Protein Goal',
  carbsGoal: 'Carb Goal',
  fatGoal: 'Fat Goal',
  waterMl: 'Water (ml)',
  overallScore: 'Overall Score',
  macroBalanceScore: 'Macro Balance Score',
  qualityScore: 'Quality Score',
  adherenceScore: 'Adherence Score',
  hydrationScore: 'Hydration Score',
  startingGlycogenPercentage: 'Starting Glycogen (%)',
  startingFluidDeficit: 'Starting Fluid Deficit',
  endingGlycogenPercentage: 'Ending Glycogen (%)',
  endingFluidDeficit: 'Ending Fluid Deficit'
}

const SENSOR_AVERAGES = new Set(['averageWatts', 'normalizedPower', 'averageHr'])
const INTAKE_TOTALS = new Set(['calories', 'waterMl'])
const INTAKE_NUTRIENTS = new Set(['protein', 'carbs', 'fat', 'fiber', 'sugar'])

function toDateKey(value: Date | string) {
  return new Date(value).toISOString().split('T')[0] || ''
}

function normalizeNumber(value: unknown) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isNaN(number) ? null : number
}

/** A missing average/min/max is a gap; an empty sum or count is zero. */
function toSeriesValue(
  value: unknown,
  aggregation: AnalyticsQueryOptions['metrics'][number]['aggregation']
) {
  return normalizeNumber(value) ?? (aggregation === 'sum' || aggregation === 'count' ? 0 : null)
}

const NUMBER_PATTERN = '^\\s*[+-]?(\\d+(\\.\\d*)?|\\.\\d+)([eE][+-]?\\d+)?\\s*$'

/** SQL for a numeric field of a source; only allowlisted and owned custom fields get through. */
function toFieldExpression(
  field: string,
  source: AnalyticsQueryOptions['source'],
  allowedCustomFields: Set<string>,
  usage: 'metric' | 'filter',
  fieldSql: Record<string, Prisma.Sql>
): Prisma.Sql {
  if (field.startsWith('custom.')) {
    const fieldKey = field.slice('custom.'.length)
    if (!allowedCustomFields.has(fieldKey)) {
      throw createError({
        statusCode: 400,
        statusMessage: `Unsupported custom ${usage}: ${field}`
      })
    }

    // A key that was deleted and defined again can still hold text from before, which is no number
    const value = Prisma.sql`("customMetrics"->>${fieldKey})`
    return Prisma.sql`CASE WHEN ${value} ~ ${NUMBER_PATTERN} THEN ${value}::double precision END`
  }

  if (!standardFieldsBySource[source].has(field)) {
    throw createError({
      statusCode: 400,
      statusMessage: `Unsupported ${usage} field: ${field}`
    })
  }

  if (fieldSql[field]) return fieldSql[field]
  // Some providers send the seconds only
  if (field === 'sleepHours') return Prisma.raw('COALESCE("sleepHours", "sleepSecs" / 3600.0)')
  // The form is not stored; it follows from fitness and fatigue.
  if (field === 'tsb') return Prisma.raw('("ctl" - "atl")')
  // Stored in joules, shown in kJ.
  if (field === 'workAboveFtp') return Prisma.raw('("workAboveFtp" / 1000.0)')
  if (source === 'workouts' && field === 'tss') {
    return workoutTssSql
  }

  // Without a power meter or a heart rate strap there is no measurement, not a zero.
  if (source === 'workouts' && SENSOR_AVERAGES.has(field)) {
    return Prisma.raw(`NULLIF("${field}", 0)`)
  }

  // Every planned or finalized day has a record, with zeros where nothing was logged. As in
  // `knownIntake`, a zero only counts next to another macro.
  if (source === 'nutrition' && INTAKE_TOTALS.has(field)) {
    return Prisma.raw(`NULLIF("${field}", 0)`)
  }
  if (source === 'nutrition' && INTAKE_NUTRIENTS.has(field)) {
    return Prisma.raw(
      `CASE WHEN GREATEST("${field}", "protein", "carbs", "fat") > 0 THEN "${field}" END`
    )
  }

  return Prisma.raw(`"${field}"`)
}

function filterValues(filter: NonNullable<AnalyticsQueryOptions['filters']>[number]): number[] {
  const values: unknown[] = filter.operator === 'in' ? filter.value : [filter.value]

  if (!Array.isArray(values) || !values.every((value) => Number.isFinite(value))) {
    throw createError({
      statusCode: 400,
      statusMessage: `Unsupported filter value for ${filter.field}`
    })
  }

  return values as number[]
}

/** A row without a value matches no filter. */
function toFilterCondition(
  filter: NonNullable<AnalyticsQueryOptions['filters']>[number],
  source: AnalyticsQueryOptions['source'],
  allowedCustomFields: Set<string>,
  fieldSql: Record<string, Prisma.Sql>
): Prisma.Sql {
  const expression = toFieldExpression(
    filter.field,
    source,
    allowedCustomFields,
    'filter',
    fieldSql
  )
  const values = filterValues(filter)

  if (values.length === 0) return Prisma.sql`FALSE`

  // Both sides are cast, so that a fraction can be compared with a whole-number column.
  const column = Prisma.sql`(${expression})::double precision`
  const params = values.map((value) => Prisma.sql`${value}::double precision`)

  if (filter.operator === 'in') return Prisma.sql`${column} IN (${Prisma.join(params)})`
  if (filter.operator === 'gt') return Prisma.sql`${column} > ${params[0]}`
  if (filter.operator === 'lt') return Prisma.sql`${column} < ${params[0]}`
  return Prisma.sql`${column} = ${params[0]}`
}

export const analyticsRepository = {
  async query(userId: string, options: AnalyticsQueryOptions) {
    if (options.comparison?.type === 'workouts') {
      if (options.comparison.mode !== 'summary') {
        throw createError({
          statusCode: 400,
          statusMessage: 'Stream and interval comparison use dedicated endpoints'
        })
      }

      // Comparisons read the chosen workouts; filtering them is not supported.
      if (options.filters?.length) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Filters are not supported for workout comparisons'
        })
      }

      return await this.queryWorkoutComparison(userId, options)
    }

    const userIds = await this.resolveTargetUserIds(userId, options.scope)

    if (userIds.length === 0) {
      return { labels: [], datasets: [] }
    }

    if (options.scope.target === 'athletes' && userIds.length > 1) {
      return await this.fillEmptyBuckets(
        await this.queryAthleteComparison(userId, userIds, options),
        userIds,
        options
      )
    }

    // The athlete's own fitness shows the same loads as the Performance page, also when filtered.
    const isOwn = options.scope.target === 'self' && options.source === 'wellness'
    const isLoadField = (field: string) => (LOAD_FIELDS as readonly string[]).includes(field)
    const isOwnLoad = (metric: AnalyticsQueryOptions['metrics'][number]) =>
      isOwn && metric.aggregation !== 'count' && isLoadField(metric.field)

    if (
      options.metrics.some(isOwnLoad) ||
      (isOwn && options.filters?.some((filter) => isLoadField(filter.field)))
    ) {
      const results = await this.queryLoadsWithStoredMetrics(userId, options, isOwnLoad)
      const chart = this.formatChartData(results, options)
      // Calculated loads have every day already
      if (!options.filters?.length && options.metrics.every(isOwnLoad)) return chart
      return await this.fillEmptyBuckets(chart, userIds, options)
    }

    const results = (await this.executeAggregatedQuery(userId, userIds, options)) as any[]
    return await this.fillEmptyBuckets(this.formatChartData(results, options), userIds, options)
  },

  /**
   * Calculated loads and stored wellness values in one set of rows, joined by bucket. A filter on a
   * load picks its days by the calculated value, any other filter by the stored one.
   */
  async queryLoadsWithStoredMetrics(
    userId: string,
    options: AnalyticsQueryOptions,
    isOwnLoad: (metric: AnalyticsQueryOptions['metrics'][number]) => boolean
  ) {
    const loads = options.metrics.filter(isOwnLoad)
    const stored = options.metrics.filter((metric) => !isOwnLoad(metric))
    const isLoadFilter = (filter: NonNullable<AnalyticsQueryOptions['filters']>[number]) =>
      (LOAD_FIELDS as readonly string[]).includes(filter.field)
    const loadFilters = (options.filters ?? [])
      .filter(isLoadFilter)
      .map((filter) => ({ ...filter, values: filterValues(filter) }))
    const storedFilters = (options.filters ?? []).filter((filter) => !isLoadFilter(filter))
    const toDays = (rows: any[]) => new Set(rows.map((row) => toDateKey(row.bucket)))

    const storedDays =
      loads.length && storedFilters.length
        ? toDays(
            (await this.executeAggregatedQuery(userId, [userId], {
              ...options,
              grouping: 'daily',
              metrics: [{ field: storedFilters[0]!.field, aggregation: 'count' }],
              filters: storedFilters
            })) as any[]
          )
        : undefined
    const loadDays =
      stored.length && loadFilters.length
        ? toDays(
            (await queryLoadSeries(userId, {
              ...options,
              grouping: 'daily',
              metrics: [{ field: 'ctl', aggregation: 'avg' }],
              filters: loadFilters
            })) as any[]
          )
        : undefined

    const [loadRows, storedRows] = await Promise.all([
      loads.length
        ? (queryLoadSeries(userId, {
            ...options,
            metrics: loads,
            filters: loadFilters,
            days: storedDays
          }) as Promise<any[]>)
        : [],
      stored.length
        ? (this.executeAggregatedQuery(
            userId,
            [userId],
            { ...options, metrics: stored, filters: storedFilters },
            { days: loadDays }
          ) as Promise<any[]>)
        : []
    ])

    const merged = new Map<string, Record<string, unknown>>()
    const join = (rows: any[], metrics: AnalyticsQueryOptions['metrics']) => {
      for (const row of rows) {
        const key = toDateKey(row.bucket)
        const target: Record<string, unknown> = merged.get(key) ?? { bucket: row.bucket }
        metrics.forEach((metric, index) => {
          target[`metric_${options.metrics.indexOf(metric)}`] = row[`metric_${index}`]
        })
        merged.set(key, target)
      }
    }
    join(loadRows, loads)
    join(storedRows, stored)
    return [...merged].sort(([a], [b]) => a.localeCompare(b)).map(([, row]) => row)
  },

  /** Adds the buckets of the range without any record. A chart without any data stays empty. */
  async fillEmptyBuckets(
    chart: { labels: string[]; datasets: Array<{ label: string; data: Array<number | null> }> },
    userIds: string[],
    options: AnalyticsQueryOptions
  ) {
    if (chart.labels.length === 0) return chart

    const athletes = await prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { timezone: true }
    })
    const timezones = new Set(athletes.map((athlete) => usableTimezone(athlete.timezone)))
    const labels = rangeBuckets(
      chart.labels,
      options,
      timezones.size > 0 ? [...timezones] : [usableTimezone(null)]
    )
    const indexes = new Map(chart.labels.map((label, index) => [label, index]))

    return {
      labels,
      datasets: chart.datasets.map((dataset, datasetIndex) => {
        // With several athletes the metrics repeat for each of them.
        const metric = options.metrics[datasetIndex % options.metrics.length]!
        return {
          ...dataset,
          data: labels.map((label) => {
            const index = indexes.get(label)
            return index === undefined
              ? toSeriesValue(null, metric.aggregation)
              : (dataset.data[index] ?? null)
          })
        }
      })
    }
  },

  async resolveTargetUserIds(
    requestingUserId: string,
    scope: AnalyticsQueryOptions['scope']
  ): Promise<string[]> {
    if (scope.target === 'self') return [requestingUserId]

    if (scope.target === 'athlete' && scope.targetId) {
      return [scope.targetId]
    }

    if (scope.target === 'athletes' && scope.targetIds?.length) {
      return Array.from(new Set(scope.targetIds))
    }

    if (scope.target === 'athlete_group' && scope.targetId) {
      const group = await (prisma as any).athleteGroup.findUnique({
        where: { id: scope.targetId },
        include: { members: true }
      })
      const memberIds: string[] = group?.members.map((member: any) => member.athleteId) || []
      if (!group || memberIds.length === 0) return memberIds
      if (group.teamId) return teamRepository.filterTeamGroupAthletes(group.teamId, memberIds)

      // Private membership can outlive a coaching relationship. Recheck on every read.
      const relationships = await prisma.coachingRelationship.findMany({
        where: {
          coachId: requestingUserId,
          athleteId: { in: memberIds },
          status: 'ACTIVE'
        },
        select: { athleteId: true }
      })
      const activeAthleteIds = new Set(relationships.map((relationship) => relationship.athleteId))
      return memberIds.filter((athleteId) => activeAthleteIds.has(athleteId))
    }

    if (scope.target === 'team' && scope.targetId) {
      const members = await (prisma as any).teamMember.findMany({
        where: { teamId: scope.targetId, role: 'ATHLETE' }
      })
      return members.map((member: any) => member.userId)
    }

    return []
  },

  async queryAthleteComparison(
    requestingUserId: string,
    userIds: string[],
    options: AnalyticsQueryOptions
  ) {
    const users = await prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true, email: true, timezone: true }
    })

    const aggregatedRows = (await this.executeAggregatedQuery(requestingUserId, userIds, options, {
      groupByUser: true,
      athletes: users
    })) as any[]

    const rowsByUser = new Map<string, any[]>()
    for (const userId of userIds) rowsByUser.set(userId, [])
    for (const row of aggregatedRows) {
      rowsByUser.get(row.userId)?.push(row)
    }

    const labels = Array.from(
      new Set(aggregatedRows.map((row: any) => toDateKey(row.bucket)))
    ).sort()

    const namesById = new Map(
      users.map((user) => [user.id, user.name || user.email || 'Unknown athlete'])
    )

    const datasets = userIds.flatMap((targetUserId) => {
      const results = rowsByUser.get(targetUserId) || []
      const valuesByLabel = new Map(results.map((row: any) => [toDateKey(row.bucket), row]))
      const athleteLabel = namesById.get(targetUserId) || 'Unknown athlete'

      return options.metrics.map((metric, metricIndex) => ({
        label:
          options.metrics.length === 1
            ? athleteLabel
            : `${athleteLabel} · ${this.getMetricLabel(metric.field, metric.aggregation)}`,
        data: labels.map((label) =>
          toSeriesValue(
            (valuesByLabel.get(label) as any)?.[`metric_${metricIndex}`],
            metric.aggregation
          )
        )
      }))
    })

    return { labels, datasets }
  },

  async queryWorkoutComparison(requestingUserId: string, options: AnalyticsQueryOptions) {
    const comparison = options.comparison
    if (!comparison || comparison.type !== 'workouts') {
      throw createError({ statusCode: 400, statusMessage: 'Missing workout comparison config' })
    }

    const workouts = await this.fetchComparisonWorkouts(requestingUserId, comparison.workoutIds)

    if (workouts.length === 0) {
      return { labels: [], datasets: [] }
    }

    const sortMode = options.xAxis?.sort || 'selected_order'
    const sorted = this.sortComparisonWorkouts(workouts, sortMode, options)

    if (options.visualType === 'scatter') {
      if (options.metrics.length < 2) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Scatter comparison requires two workout metrics'
        })
      }

      if (options.metrics.length > 2) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Scatter comparison supports exactly two workout metrics'
        })
      }

      const [xMetric, yMetric] = options.metrics
      if (!xMetric || !yMetric) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Scatter comparison requires exactly two workout metrics'
        })
      }

      return {
        labels: [],
        datasets: [
          {
            label: `${this.getMetricLabel(xMetric.field, xMetric.aggregation)} vs ${this.getMetricLabel(yMetric.field, yMetric.aggregation)}`,
            data: sorted
              .map((workout) => {
                const x = this.readWorkoutMetricValue(workout, xMetric.field)
                const y = this.readWorkoutMetricValue(workout, yMetric.field)
                if (x === null || y === null) return null

                return {
                  x,
                  y,
                  label: this.getComparisonWorkoutLabel(workout),
                  workoutId: workout.id
                }
              })
              .filter(Boolean)
          }
        ]
      }
    }

    const labels = sorted.map((workout) => this.getComparisonWorkoutLabel(workout))
    const datasets = options.metrics.map((metric) => ({
      label: this.getMetricLabel(metric.field, metric.aggregation),
      data: sorted.map((workout) => this.readWorkoutMetricValue(workout, metric.field))
    }))

    return { labels, datasets }
  },

  async fetchComparisonWorkouts(requestingUserId: string, workoutIds: string[]) {
    const [customFields, workouts] = await Promise.all([
      prisma.customFieldDefinition.findMany({
        where: {
          ownerId: requestingUserId,
          dataType: 'NUMBER',
          entityType: 'WORKOUT'
        },
        select: { fieldKey: true }
      }),
      prisma.workout.findMany({
        where: {
          id: { in: workoutIds }
        },
        select: {
          id: true,
          userId: true,
          date: true,
          title: true,
          type: true,
          durationSec: true,
          distanceMeters: true,
          averageWatts: true,
          normalizedPower: true,
          averageHr: true,
          ...WORKOUT_LOAD_SELECT,
          intensity: true,
          calories: true,
          efficiencyFactor: true,
          decoupling: true,
          powerHrRatio: true,
          elapsedTimeSec: true,
          kilojoules: true,
          variabilityIndex: true,
          workAboveFtp: true,
          customMetrics: true,
          user: {
            select: {
              name: true,
              email: true,
              timezone: true
            }
          }
        }
      })
    ])
    const allowedCustomFields = new Set(customFields.map((field) => field.fieldKey))

    const byId = new Map(workouts.map((workout) => [workout.id, workout]))

    return workoutIds
      .map((id) => byId.get(id))
      .filter((workout) => workout !== undefined)
      .map((workout) => ({
        ...withTssOrigin(workout),
        _allowedCustomFields: allowedCustomFields
      }))
  },

  sortComparisonWorkouts(
    workouts: Array<
      ComparisonWorkout & {
        user?: { name: string | null; email: string | null; timezone?: string | null }
      }
    >,
    sortMode: NonNullable<AnalyticsQueryOptions['xAxis']>['sort'],
    options: AnalyticsQueryOptions
  ) {
    if (sortMode === 'chronological') {
      return [...workouts].sort(
        (left, right) => new Date(left.date).getTime() - new Date(right.date).getTime()
      )
    }

    if (sortMode === 'metric_desc') {
      const sortField = options.xAxis?.sortMetricField || options.metrics[0]?.field
      if (!sortField) return workouts

      return [...workouts].sort((left, right) => {
        const leftValue = this.readWorkoutMetricValue(left, sortField) ?? Number.NEGATIVE_INFINITY
        const rightValue = this.readWorkoutMetricValue(right, sortField) ?? Number.NEGATIVE_INFINITY
        return rightValue - leftValue
      })
    }

    return workouts
  },

  readWorkoutMetricValue(
    workout: ComparisonWorkout & { _allowedCustomFields?: Set<string> },
    field: string
  ) {
    if (field.startsWith('custom.')) {
      const fieldKey = field.slice('custom.'.length)
      if (!workout._allowedCustomFields?.has(fieldKey)) {
        throw createError({
          statusCode: 400,
          statusMessage: `Unsupported custom metric: ${field}`
        })
      }

      const value = (workout.customMetrics as Record<string, unknown> | null)?.[fieldKey]
      // The same values as `toFieldExpression` takes: blank text or true is no number
      return typeof value === 'number' ||
        (typeof value === 'string' && new RegExp(NUMBER_PATTERN).test(value))
        ? normalizeNumber(value)
        : null
    }

    if (!standardFieldsBySource.workouts.has(field)) {
      throw createError({
        statusCode: 400,
        statusMessage: `Unsupported workout comparison metric: ${field}`
      })
    }

    if (field === 'tss') return getStressScoreFields(workout).tss

    const value = normalizeNumber((workout as any)[field])
    // Stored in joules, shown in kJ.
    if (field === 'workAboveFtp' && value !== null) return value / 1000
    // Without a power meter or a heart rate strap there is no measurement, not a zero.
    return value === 0 && SENSOR_AVERAGES.has(field) ? null : value
  },

  getComparisonWorkoutLabel(
    workout: ComparisonWorkout & {
      user?: { name: string | null; email: string | null; timezone?: string | null }
    }
  ) {
    const athleteLabel = workout.user?.name || workout.user?.email || 'Athlete'
    const dateLabel = formatUserDate(
      new Date(workout.date),
      usableTimezone(workout.user?.timezone),
      'MMM d'
    )
    return `${dateLabel} · ${workout.title} · ${athleteLabel}`
  },

  async executeAggregatedQuery(
    requestingUserId: string,
    userIds: string[],
    options: AnalyticsQueryOptions,
    queryOptions?: {
      groupByUser?: boolean
      athletes?: Array<{ id: string; timezone: string | null }>
      /** Only the records of these days. */
      days?: Set<string>
    }
  ) {
    const dateField = 'date'
    const interval =
      options.grouping === 'daily' ? 'day' : options.grouping === 'weekly' ? 'week' : 'month'

    const [customFields, athletes] = await Promise.all([
      prisma.customFieldDefinition.findMany({
        where: {
          ownerId: requestingUserId,
          dataType: 'NUMBER',
          entityType:
            options.source === 'workouts'
              ? 'WORKOUT'
              : options.source === 'wellness'
                ? 'WELLNESS'
                : 'NUTRITION'
        },
        select: { fieldKey: true }
      }),
      queryOptions?.athletes
        ? Promise.resolve(queryOptions.athletes)
        : prisma.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, timezone: true }
          })
    ])
    const allowedCustomFields = new Set(customFields.map((field) => field.fieldKey))
    const fields = [...options.metrics, ...(options.filters ?? [])].map(({ field }) => field)
    const [fieldSql, tableNameSql] =
      options.source === 'wellness'
        ? await Promise.all([
            wellnessFieldSql(userIds, options.timeRange, fields),
            wellnessTableSql(userIds, options.timeRange, fields)
          ])
        : [{}, Prisma.raw(options.source === 'workouts' ? '"Workout"' : '"Nutrition"')]

    const metricClauses = options.metrics.map((metric, index) => {
      const aggregationMap: Record<
        AnalyticsQueryOptions['metrics'][number]['aggregation'],
        string
      > = {
        sum: 'SUM',
        avg: 'AVG',
        max: 'MAX',
        min: 'MIN',
        count: 'COUNT'
      }
      const aggregation = aggregationMap[metric.aggregation]
      const expression = toFieldExpression(
        metric.field,
        options.source,
        allowedCustomFields,
        'metric',
        fieldSql
      )

      return Prisma.sql`${Prisma.raw(aggregation)}(${expression}) AS ${Prisma.raw(`metric_${index}`)}`
    })

    const dateFieldSql = Prisma.raw(`"${dateField}"`)

    // Range and buckets follow each athlete's own calendar; only workouts are stored as instants.
    const zones = new Map(athletes.map((athlete) => [athlete.id, athlete.timezone]))
    const byZone = new Map<string, string[]>()
    for (const id of userIds) {
      const zone = usableTimezone(zones.get(id))
      byZone.set(zone, [...(byZone.get(zone) || []), id])
    }

    const { startDate, endDate } = options.timeRange
    const rangeClauses = Array.from(byZone, ([zone, ids]) => {
      let range
      if (options.source === 'workouts') {
        range = timestampRange(startDate, endDate, zone)
      } else {
        const { first, last } = rangeDays(startDate, endDate, zone)
        range = { gte: first, lte: last }
      }
      return Prisma.sql`("userId" IN (${Prisma.join(ids)}) AND ${dateFieldSql} >= ${range.gte} AND ${dateFieldSql} <= ${range.lte})`
    })

    let bucketSource: Prisma.Sql = dateFieldSql
    if (options.source === 'workouts') {
      const cases = Array.from(
        byZone,
        ([zone, ids]) => Prisma.sql`WHEN "userId" IN (${Prisma.join(ids)}) THEN ${zone}::text`
      )
      const zoneSql =
        byZone.size === 1
          ? Prisma.sql`${[...byZone.keys()][0]}::text`
          : Prisma.sql`(CASE ${Prisma.join(cases, ' ')} END)`
      bucketSource = Prisma.sql`(${dateFieldSql} AT TIME ZONE 'UTC') AT TIME ZONE ${zoneSql}`
    }

    const conditions: Prisma.Sql[] = [Prisma.sql`(${Prisma.join(rangeClauses, ' OR ')})`]

    if (options.source === 'workouts') {
      conditions.push(Prisma.sql`"isDuplicate" = false`)
    }

    if (queryOptions?.days) {
      const days = Array.from(queryOptions.days, (day) => new Date(day))
      conditions.push(
        days.length ? Prisma.sql`${dateFieldSql} IN (${Prisma.join(days)})` : Prisma.sql`FALSE`
      )
    }

    for (const filter of options.filters ?? []) {
      conditions.push(toFilterCondition(filter, options.source, allowedCustomFields, fieldSql))
    }

    const metricListSql = metricClauses.reduce<Prisma.Sql>(
      (acc, clause, index) => (index === 0 ? clause : Prisma.sql`${acc}, ${clause}`),
      Prisma.empty
    )
    const whereClauseSql = conditions.reduce<Prisma.Sql>(
      (acc, clause, index) => (index === 0 ? clause : Prisma.sql`${acc} AND ${clause}`),
      Prisma.empty
    )

    if (queryOptions?.groupByUser) {
      return await prisma.$queryRaw(
        Prisma.sql`
          SELECT
            "userId",
            date_trunc(${interval}, ${bucketSource}) AS bucket,
            ${metricListSql}
          FROM ${tableNameSql}
          WHERE ${whereClauseSql}
          GROUP BY 1, 2
          ORDER BY 2 ASC
        `
      )
    }

    return await prisma.$queryRaw(
      Prisma.sql`
        SELECT
          date_trunc(${interval}, ${bucketSource}) AS bucket,
          ${metricListSql}
        FROM ${tableNameSql}
        WHERE ${whereClauseSql}
        GROUP BY 1
        ORDER BY 1 ASC
      `
    )
  },

  formatChartData(results: any[], options: AnalyticsQueryOptions) {
    const labels = results.map((result) => toDateKey(result.bucket))

    const datasets = options.metrics.map((metric, index) => ({
      label: this.getMetricLabel(metric.field, metric.aggregation),
      data: results.map((result) => toSeriesValue(result[`metric_${index}`], metric.aggregation))
    }))

    return { labels, datasets }
  },

  getMetricLabel(
    field: string,
    aggregation: AnalyticsQueryOptions['metrics'][number]['aggregation']
  ) {
    if (field.startsWith('custom.')) {
      return field.slice('custom.'.length)
    }

    return comparisonMetricLabels[field] || `${field} (${aggregation})`
  }
}
