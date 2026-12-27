<template>
  <div>
    <SharePageState v-if="loading" loading :message="t('workout_loading')" />
    <SharePageState v-else-if="error" :message="error" />

    <template v-else-if="workout">
      <SharePageHeader
        :byline="t('workout_shared_by', { name: workout.user?.name || t('common_default_user') })"
        :image="workout.user?.image || null"
        :name="workout.user?.name || t('common_user')"
        :title="workout.title"
      >
        <span>{{ formatDate(workout.date) }}</span>
        <span v-if="workout.type" class="flex items-center gap-2">
          <UiSportIcon :type="workout.type" size="sm" />
          {{ activityTypeLabel(workout.type) }}
        </span>
        <span class="tabular-nums">{{ formatDuration(workout.durationSec) }}</span>
      </SharePageHeader>

      <div class="public-wrap space-y-6 py-6 lg:py-10">
        <div class="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div
            class="rounded-xl border border-default bg-default p-4 sm:p-6 space-y-4"
            :class="scoreRows.length ? 'lg:col-span-2' : 'lg:col-span-3'"
          >
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted">
              <UiDataAttribution
                v-if="getAttributionRule(workout.source)"
                :provider="workout.source"
                :device-name="workout.deviceName"
                :fallback-label="getWorkoutSourceLabel(workout, te)"
                mode="minimal"
              />
              <span v-else-if="getWorkoutSourceLabel(workout, te)">
                {{ getWorkoutSourceLabel(workout, te) }}
              </span>
              <!-- Garmin data that came through another service is credited to Garmin as well. -->
              <UiDataAttribution
                v-if="workout.source !== 'garmin' && getGarminCredit(workout)"
                provider="garmin"
                :device-name="workout.deviceName"
                mode="minimal"
              />
              <span v-if="workout.deviceName && !getGarminCredit(workout)">
                {{ workout.deviceName }}
              </span>
            </div>

            <div v-if="keyStats.length" class="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <UTooltip
                v-for="stat in keyStats"
                :key="stat.key"
                :disabled="!stat.hint"
                :content="{ side: 'top' }"
                :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
                arrow
              >
                <UiStatCard
                  flat
                  :class="{ 'cursor-help': stat.hint }"
                  :label="stat.label"
                  :value="stat.value"
                  :unit="stat.unit"
                />
                <template #content>
                  <div class="text-left text-sm">{{ stat.hint }}</div>
                </template>
              </UTooltip>
            </div>

            <p v-if="workout.description" class="whitespace-pre-wrap text-sm text-toned">
              {{ workoutDescriptionText(workout.description, te) }}
            </p>
          </div>

          <div
            v-if="scoreRows.length"
            class="rounded-xl border border-default bg-default p-4 sm:p-6"
          >
            <h2 class="text-lg font-semibold text-highlighted mb-4">
              {{ t('workout_performance_scores') }}
            </h2>
            <dl class="space-y-3">
              <div v-for="row in scoreRows" :key="row.label" class="flex items-center gap-4">
                <dt class="w-28 shrink-0 text-sm text-muted">{{ row.label }}</dt>
                <dd class="flex flex-1 items-center gap-4">
                  <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-elevated">
                    <div
                      class="h-full rounded-full bg-primary"
                      :style="{ width: `${row.value * 10}%` }"
                    />
                  </div>
                  <span
                    class="w-6 text-right text-sm font-semibold tabular-nums text-highlighted"
                    >{{ row.value }}</span
                  >
                </dd>
              </div>
            </dl>
          </div>
        </div>

        <div
          v-if="hasTrainingMetrics(workout)"
          class="rounded-xl border border-default bg-default p-4 sm:p-6"
        >
          <h2 class="text-lg font-semibold text-highlighted mb-4">
            {{ t('workout_training_impact') }}
          </h2>
          <dl class="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div v-for="metric in trainingImpact" :key="metric.key">
              <dt class="text-xs font-medium text-muted">
                <UTooltip
                  :content="{ side: 'top' }"
                  :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
                  arrow
                >
                  <span class="cursor-help border-b border-dashed border-accented">
                    {{ metric.label }}
                  </span>
                  <template #content>
                    <div class="text-left text-sm">{{ metric.hint }}</div>
                  </template>
                </UTooltip>
              </dt>
              <dd class="mt-1 text-2xl font-semibold tabular-nums" :class="metric.tone">
                {{ metric.value }}
              </dd>
            </div>
          </dl>
        </div>

        <PlanAdherence
          v-if="workout.plannedWorkout"
          :adherence="workout.planAdherence"
          :planned-workout="workout.plannedWorkout"
        />

        <div
          v-if="workout.aiAnalysisJson"
          class="rounded-xl border border-default bg-default p-4 sm:p-6 space-y-6"
        >
          <div>
            <h2 class="flex items-center gap-2 text-lg font-semibold text-highlighted">
              <UIcon name="i-ph-sparkle-bold" class="size-5 text-primary" />
              {{ t('workout_ai_analysis') }}
            </h2>
            <p v-if="workout.analysisOutdated" class="mt-2 text-sm text-warning">
              {{ t('workout_analysis_outdated') }}
            </p>
            <p class="mt-3 max-w-3xl whitespace-pre-wrap text-lg leading-relaxed text-highlighted">
              {{ workout.aiAnalysisJson.executive_summary }}
            </p>
          </div>

          <div
            v-if="workout.aiAnalysisJson.sections"
            class="grid grid-cols-1 gap-x-10 gap-y-6 border-t border-default pt-6 md:grid-cols-2"
          >
            <section v-for="(section, index) in workout.aiAnalysisJson.sections" :key="index">
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="text-base font-semibold text-highlighted">{{ section.title }}</h3>
                <UBadge
                  v-if="section.status_label || section.status"
                  :color="getAnalysisStatusColor(section.status)"
                  variant="subtle"
                  size="sm"
                >
                  {{ section.status_label || enumLabel(section.status) }}
                </UBadge>
              </div>
              <ul class="mt-2 list-disc space-y-1.5 pl-5 text-sm text-toned">
                <li v-for="(point, pIndex) in section.analysis_points" :key="pIndex">
                  {{ point }}
                </li>
              </ul>
            </section>
          </div>

          <div
            v-if="
              workout.aiAnalysisJson.strengths?.length || workout.aiAnalysisJson.weaknesses?.length
            "
            class="grid grid-cols-1 gap-x-10 gap-y-6 border-t border-default pt-6 md:grid-cols-2"
          >
            <section v-if="workout.aiAnalysisJson.strengths?.length">
              <h3 class="text-base font-semibold text-highlighted">{{ t('workout_strengths') }}</h3>
              <ul class="mt-2 space-y-1.5">
                <li
                  v-for="(strength, index) in workout.aiAnalysisJson.strengths"
                  :key="index"
                  class="flex items-start gap-2 text-sm text-toned"
                >
                  <UIcon name="i-ph-check-bold" class="mt-0.5 size-4 shrink-0 text-success" />
                  <span>{{ strength }}</span>
                </li>
              </ul>
            </section>
            <section v-if="workout.aiAnalysisJson.weaknesses?.length">
              <h3 class="text-base font-semibold text-highlighted">
                {{ t('workout_areas_improve') }}
              </h3>
              <ul class="mt-2 space-y-1.5">
                <li
                  v-for="(weakness, index) in workout.aiAnalysisJson.weaknesses"
                  :key="index"
                  class="flex items-start gap-2 text-sm text-toned"
                >
                  <UIcon name="i-ph-trend-up-bold" class="mt-0.5 size-4 shrink-0 text-warning" />
                  <span>{{ weakness }}</span>
                </li>
              </ul>
            </section>
          </div>
        </div>

        <!-- Everything after the answer opens on demand, as on the workout page in the app. -->
        <div class="space-y-3">
          <UiFold v-if="shouldShowPowerCurve(workout)" :title="t('workout_power_curve')" open>
            <PowerCurveChart :workout-id="workout.id" :public-token="token" />
          </UiFold>
          <template v-if="workout.hasStreams">
            <UiFold :title="t('workout_timeline')" open="desktop">
              <WorkoutTimeline
                :owner-units="units"
                :owner-temperature-units="workout.user?.temperatureUnits"
                :workout-id="workout.id"
                :public-token="token"
                :activity-type="workout.type"
                class="border-0! p-0!"
              />
            </UiFold>
            <UiFold :title="t('workout_intervals')">
              <IntervalsAnalysis
                :owner-units="units"
                :workout-id="workout.id"
                :public-token="token"
                class="border-0! p-0!"
              />
            </UiFold>
            <UiFold :title="t('workout_advanced_analytics')">
              <AdvancedWorkoutMetrics
                :workout-id="workout.id"
                :activity-type="workout.type"
                :public-token="token"
                class="border-0! p-0!"
              />
            </UiFold>
            <UiFold v-if="hasSpeed" :title="t('workout_pacing')">
              <PacingAnalysis
                :owner-units="units"
                :workout-id="workout.id"
                :activity-type="workout.type"
                :public-token="token"
                :moving-time-sec="workout.durationSec"
                :distance-meters="workout.distanceMeters"
                class="border-0! p-0!"
              />
            </UiFold>
          </template>
          <UiFold v-if="hasEfficiencyMetrics(workout)" :title="te('efficiency_title')">
            <EfficiencyMetricsCard
              hide-title
              :metrics="{
                variabilityIndex: workout.variabilityIndex,
                efficiencyFactor: workout.efficiencyFactor,
                decoupling: workout.decoupling,
                powerHrRatio: workout.powerHrRatio,
                polarizationIndex: workout.polarizationIndex,
                lrBalance: workout.lrBalance
              }"
              class="border-0! p-0!"
            />
          </UiFold>
          <UiFold v-if="availableMetrics.length > 0" :title="t('workout_detailed_metrics')">
            <dl class="grid grid-cols-1 gap-x-8 md:grid-cols-2 lg:grid-cols-3">
              <div
                v-for="metric in availableMetrics"
                :key="metric.key"
                class="flex items-baseline justify-between gap-4 border-b border-default py-2"
              >
                <dt>
                  <UTooltip
                    :content="{ side: 'top' }"
                    :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
                    arrow
                  >
                    <span
                      class="cursor-help border-b border-dashed border-accented text-sm text-muted"
                    >
                      {{ t(`workout_metric_${metric.key}`) }}
                    </span>
                    <template #content>
                      <div class="text-left text-sm">
                        {{
                          metricTooltipKeys[metric.label]
                            ? tt(metricTooltipKeys[metric.label]!)
                            : ''
                        }}
                      </div>
                    </template>
                  </UTooltip>
                </dt>
                <dd class="text-sm font-semibold tabular-nums text-highlighted">
                  {{ metric.value }}
                </dd>
              </div>
            </dl>
          </UiFold>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
  import { formatCadenceWithUnit, workoutCadence } from '#shared/cadence'
  import { getEffectiveTss, getStressScore, getStressScoreUnit } from '~~/shared/training-load'
  import { useTranslate } from '@tolgee/vue'
  import { getGarminCredit } from '#shared/garmin'
  import { hasPowerStream, hasPowerSummary } from '#shared/power-use'
  import { hasFtpOfItsSport } from '#shared/workout-support-matrix'
  import { getWorkoutSourceLabel } from '~/utils/workout-source'
  import { workoutDescriptionText } from '~/utils/stored-texts'
  import { getAnalysisStatusColor } from '~/utils/analysis-status'
  import { getAttributionRule } from '~/utils/attribution-rules'
  import {
    formatActivityPace,
    formatDistance,
    formatTemperature,
    formatVelocity
  } from '~/utils/metrics'
  import { serializeJsonLd } from '~/utils/publicRichText'
  import PlanAdherence from '~/components/workouts/PlanAdherence.vue'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('share')
  const { t: tp } = useTranslate('performance')
  const { t: te } = useTranslate('workout')
  const { t: tt } = useTranslate('workout-tooltips')
  const { formatLocalizedDate } = useLocalizedDate()

  const { enumLabel, activityTypeLabel } = useEnumLabel()

  // Public share page - accessible to everyone (authenticated or not)
  definePageMeta({
    layout: 'share'
  })

  const route = useRoute()
  const token = computed(() => String(route.params.token || ''))

  const {
    data: workout,
    pending: loading,
    error: fetchError
  } = (await useAsyncData<any>(
    () => `share-workout-${token.value}`,
    () => ($fetch as any)(`/api/share/workouts/${token.value}`),
    { watch: [token] }
  )) as any

  if (import.meta.server && (!workout.value || fetchError.value)) {
    const event = useRequestEvent()
    if (event) setResponseStatus(event, fetchError.value?.statusCode ?? 404)
  }

  const error = computed(() => {
    if (fetchError.value) {
      return serverError(fetchError.value) || t.value('workout_load_failed')
    }
    return null
  })

  // Formatters
  function formatDate(date: string | Date) {
    if (!date) return ''
    return formatLocalizedDate(date, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      // The athlete's time, named, so that it reads the same to everyone
      timeZone: workout.value?.user?.timezone || 'UTC',
      timeZoneName: 'short'
    })
  }

  const pageTitle = computed(() =>
    workout.value
      ? `${t.value('workout_meta_title', { title: workout.value.title })} | Coach Watts`
      : `${t.value('workout_meta_title_fallback')} | Coach Watts`
  )
  const pageDescription = computed(() => {
    if (workout.value) {
      const dateStr = formatDate(workout.value.date)
      const summary = workout.value.aiAnalysisJson?.executive_summary || ''
      return t
        .value('workout_meta_description', {
          type: workout.value.type || '',
          title: workout.value.title,
          date: dateStr,
          summary
        })
        .substring(0, 160)
    }
    return t.value('workout_meta_description_fallback')
  })

  const config = useRuntimeConfig()
  const siteUrl = config.public.siteUrl || 'http://localhost:3000'
  const imageUrl = computed(() => `${siteUrl}/api/share/workouts/${token.value}/image`)

  useHead({
    title: () =>
      workout.value
        ? t.value('workout_meta_title', { title: workout.value.title })
        : t.value('workout_meta_title_fallback'),
    meta: [
      { name: 'description', content: pageDescription },
      { property: 'og:title', content: pageTitle },
      { property: 'og:description', content: pageDescription },
      { property: 'og:type', content: 'article' },
      { property: 'og:image', content: imageUrl },
      { property: 'og:image:width', content: '1080' },
      { property: 'og:image:height', content: '1920' },
      { property: 'article:published_time', content: computed(() => workout.value?.date) },
      { name: 'twitter:title', content: pageTitle },
      { name: 'twitter:description', content: pageDescription },
      { name: 'twitter:card', content: 'summary_large_image' },
      { name: 'twitter:image', content: imageUrl }
    ],
    script: [
      {
        type: 'application/ld+json',
        innerHTML: computed(() =>
          serializeJsonLd({
            '@context': 'https://schema.org',
            '@type': 'Report',
            name: workout.value?.title,
            description: pageDescription.value,
            datePublished: workout.value?.date,
            author: {
              '@type': 'Person',
              name: workout.value?.user?.name || 'Coach Watts User'
            }
          })
        )
      }
    ]
  })

  function formatDuration(seconds: number) {
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    const secs = seconds % 60
    if (hours > 0) return `${hours}h ${minutes}m ${secs}s`
    if (minutes > 0) return `${minutes}m ${secs}s`
    return `${secs}s`
  }

  function shouldShowPowerCurve(w: any) {
    if (!w) return false
    // Show power curve if workout has stream data and power metrics
    return w.hasStreams && (w.averageWatts || w.maxWatts)
  }

  function hasEfficiencyMetrics(w: any) {
    if (!w) return false
    return (
      w.variabilityIndex !== null ||
      w.efficiencyFactor !== null ||
      w.decoupling !== null ||
      w.powerHrRatio !== null ||
      w.polarizationIndex !== null ||
      w.lrBalance !== null
    )
  }

  function hasTrainingMetrics(w: any) {
    if (!w) return false
    return getStressScore(w) > 0 && (w.ctl !== null || w.atl !== null)
  }

  function calculateForm(w: any) {
    if (!w || w.ctl === null || w.atl === null) return null
    return Math.round(w.ctl - w.atl)
  }

  /** Colour of the training stress balance: fresh is good, deep fatigue is bad. */
  function getFormTone(form: number | null) {
    if (form === null || (form >= -10 && form < 5) || form >= 25) return 'text-highlighted'
    if (form >= 5) return 'text-success'
    return form >= -30 ? 'text-warning' : 'text-error'
  }

  const hasSpeed = computed(() =>
    Boolean(workout.value?.averageSpeed || workout.value?.hasVelocity)
  )

  const scoreRows = computed(() => {
    const w = workout.value
    if (!w) return []
    return [
      { label: tp.value('score_overall'), value: w.overallScore },
      { label: tp.value('score_technical'), value: w.technicalScore },
      { label: tp.value('score_effort'), value: w.effortScore },
      { label: tp.value('score_pacing'), value: w.pacingScore },
      { label: tp.value('score_execution'), value: w.executionScore }
    ].filter((row) => row.value)
  })

  /** The page shows the workout as its owner sees it, whoever opens the link. */
  const units = computed(() => workout.value?.user?.distanceUnits || 'Kilometers')

  const speedStat = computed(() => {
    const { type, distanceMeters, durationSec } = workout.value ?? {}
    if (!distanceMeters || !durationSec) return null
    const isPace = /run|walk|hike|swim/i.test(type ?? '')
    return {
      key: 'speed',
      label: te.value(isPace ? 'pacing_avg_pace' : 'pacing_avg_speed'),
      value: isPace
        ? formatActivityPace((durationSec / distanceMeters) * 1000, units.value, type)
        : formatVelocity(distanceMeters / durationSec, units.value)
    }
  })

  const keyStats = computed(() => {
    const w = workout.value
    if (!w) return []
    const stats: {
      key: string
      label: string
      value: string | number
      unit?: string
      hint?: string
    }[] = [
      {
        key: 'distance',
        label: te.value('metrics_distance'),
        value: w.distanceMeters ? formatDistance(w.distanceMeters, units.value) : ''
      },
      ...(speedStat.value ? [speedStat.value] : []),
      {
        key: 'load',
        label: t.value('workout_training_load'),
        value: getEffectiveTss(w) != null ? formatNumber(getStressScore(w)) : '',
        unit: getStressScoreUnit(w) === 'TRIMP' ? 'TRIMP' : undefined,
        hint: tt.value('training_load')
      },
      {
        key: 'hr',
        label: t.value('workout_avg_hr'),
        value: w.averageHr,
        unit: 'bpm',
        hint: tt.value('avg_hr')
      },
      {
        key: 'power',
        label: t.value('workout_avg_power'),
        value: w.averageWatts,
        unit: 'W',
        hint: tt.value('avg_power')
      },
      {
        key: 'np',
        label: t.value('workout_norm_power'),
        value: w.normalizedPower,
        unit: 'W',
        hint: tt.value('norm_power')
      }
    ]
    return stats.filter((stat) => stat.value)
  })

  const trainingImpact = computed(() => {
    const w = workout.value
    if (!w) return []
    const form = calculateForm(w)
    return [
      {
        key: 'tss',
        label: getStressScoreUnit(w) === 'TRIMP' ? 'TRIMP' : t.value('workout_tss_load'),
        value: formatNumber(getStressScore(w)),
        hint: tt.value('tss_load'),
        tone: 'text-highlighted'
      },
      {
        key: 'ctl',
        label: t.value('workout_fitness_ctl'),
        value: w.ctl != null ? Math.round(w.ctl) : '-',
        hint: tt.value('fitness_ctl'),
        tone: 'text-highlighted'
      },
      {
        key: 'atl',
        label: t.value('workout_fatigue_atl'),
        value: w.atl != null ? Math.round(w.atl) : '-',
        hint: tt.value('fatigue_atl'),
        tone: 'text-highlighted'
      },
      {
        key: 'tsb',
        label: t.value('workout_form_tsb'),
        value: form ?? '-',
        hint: tt.value('form_tsb'),
        tone: getFormTone(form)
      }
    ]
  })

  // Available metrics computed property - only shows non-null values
  const availableMetrics = computed(() => {
    if (!workout.value) return []

    const metrics: Array<{ key: string; label: string; value: string }> = []
    const w = workout.value

    // Power metrics
    if (w.averageWatts)
      metrics.push({ key: 'avgPower', label: 'Average Power', value: `${w.averageWatts} W` })
    if (w.maxWatts) metrics.push({ key: 'maxPower', label: 'Max Power', value: `${w.maxWatts} W` })
    if (w.normalizedPower)
      metrics.push({ key: 'np', label: 'Normalized Power', value: `${w.normalizedPower} W` })
    if (w.weightedAvgWatts)
      metrics.push({ key: 'wap', label: 'Weighted Avg Power', value: `${w.weightedAvgWatts} W` })

    // Heart rate metrics
    if (w.maxHr) metrics.push({ key: 'maxHr', label: 'Max HR', value: `${w.maxHr} bpm` })

    // Cadence metrics
    const cadence = (value: number) => formatCadenceWithUnit(workoutCadence(w, value), w.type)
    if (w.averageCadence)
      metrics.push({
        key: 'avgCad',
        label: 'Average Cadence',
        value: cadence(w.averageCadence)
      })
    if (w.maxCadence)
      metrics.push({ key: 'maxCad', label: 'Max Cadence', value: cadence(w.maxCadence) })

    // Advanced metrics
    if (w.variabilityIndex)
      metrics.push({
        key: 'vi',
        label: 'Variability Index',
        value: formatNumber(w.variabilityIndex, 3)
      })
    if (w.powerHrRatio)
      metrics.push({ key: 'phr', label: 'Power/HR Ratio', value: formatNumber(w.powerHrRatio, 2) })
    if (w.efficiencyFactor)
      metrics.push({
        key: 'ef',
        label: 'Efficiency Factor',
        value: formatNumber(w.efficiencyFactor, 2)
      })
    if (w.decoupling)
      metrics.push({ key: 'dec', label: 'Decoupling', value: `${formatNumber(w.decoupling, 1)}%` })
    if (w.polarizationIndex)
      metrics.push({
        key: 'pi',
        label: 'Polarization Index',
        value: formatNumber(w.polarizationIndex, 2)
      })
    if (w.lrBalance)
      metrics.push({ key: 'lr', label: 'L/R Balance', value: `${formatNumber(w.lrBalance, 1)}%` })

    // Training status
    if (w.ctl) metrics.push({ key: 'ctl', label: 'CTL (Fitness)', value: formatNumber(w.ctl, 1) })
    if (w.atl) metrics.push({ key: 'atl', label: 'ATL (Fatigue)', value: formatNumber(w.atl, 1) })
    if (w.ftp && hasPowerSummary(w) && hasFtpOfItsSport(w))
      metrics.push({ key: 'ftp', label: 'FTP at Time', value: `${w.ftp} W` })

    // Subjective metrics
    if (w.rpe) metrics.push({ key: 'rpe', label: 'RPE', value: `${w.rpe}/10` })
    if (w.sessionRpe) metrics.push({ key: 'srpe', label: 'Session RPE', value: `${w.sessionRpe}` })
    if (w.feel) metrics.push({ key: 'feel', label: 'Feel', value: `${w.feel}/5` })
    if (w.trimp) metrics.push({ key: 'trimp', label: 'TRIMP', value: `${w.trimp}` })

    // Environment
    if (w.avgTemp !== null && w.avgTemp !== undefined)
      metrics.push({
        key: 'temp',
        label: 'Avg Temperature',
        value: formatTemperature(w.avgTemp, w.user?.temperatureUnits || 'Celsius')
      })
    if (w.trainer !== null && w.trainer !== undefined)
      metrics.push({
        key: 'trainer',
        label: 'Indoor Trainer',
        value: w.trainer ? t.value('workout_yes') : t.value('workout_no')
      })

    return metrics
  })
</script>
