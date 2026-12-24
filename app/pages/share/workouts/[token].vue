<template>
  <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
    <div v-if="loading" class="flex items-center justify-center py-12">
      <div class="text-center">
        <div class="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-primary-500" />
        <p class="mt-4 text-sm text-gray-600 dark:text-gray-400">{{ t('workout_loading') }}</p>
      </div>
    </div>

    <div v-else-if="error" class="text-center py-12">
      <div class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-8 max-w-md mx-auto">
        <UIcon
          name="i-heroicons-exclamation-triangle"
          class="w-12 h-12 text-red-500 mx-auto mb-4"
        />
        <h3 class="text-lg font-semibold text-gray-900 dark:text-white mb-2">
          {{ t('common_unavailable') }}
        </h3>
        <p class="text-gray-600 dark:text-gray-400 mb-6">{{ error }}</p>
        <UButton to="/" color="primary" variant="solid">{{ t('common_go_home') }}</UButton>
      </div>
    </div>

    <div v-else-if="workout" class="space-y-6">
      <!-- Header Section: Workout Info (2/3) + Performance Scores (1/3) -->
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <!-- Workout Info Card - 2/3 -->
        <div class="lg:col-span-2">
          <div
            class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 h-full border border-gray-200 dark:border-gray-700"
          >
            <div class="flex items-start justify-between mb-4">
              <div class="flex-1">
                <div class="flex items-center gap-3 mb-2">
                  <UAvatar
                    :src="workout.user?.image || undefined"
                    :alt="workout.user?.name || t('common_user')"
                    size="xs"
                  />
                  <span class="text-sm text-gray-500 dark:text-gray-400">
                    {{
                      t('workout_shared_by', {
                        name: workout.user?.name || t('common_default_user')
                      })
                    }}
                  </span>
                </div>
                <h1 class="text-2xl font-bold text-gray-900 dark:text-white mb-2">
                  {{ workout.title }}
                </h1>
                <div class="flex flex-wrap gap-3 text-sm text-gray-600 dark:text-gray-400">
                  <div class="flex items-center gap-1">
                    <UIcon name="i-heroicons-calendar" class="w-4 h-4" />
                    {{ formatDate(workout.date) }}
                  </div>
                  <div v-if="workout.type" class="flex items-center gap-1">
                    <UIcon name="i-heroicons-tag" class="w-4 h-4" />
                    {{ workout.type }}
                  </div>
                  <div class="flex items-center gap-1">
                    <UIcon name="i-heroicons-clock" class="w-4 h-4" />
                    {{ formatDuration(workout.durationSec) }}
                  </div>
                </div>
              </div>
              <div class="flex gap-2">
                <span
                  v-if="workout.deviceName && !getGarminCredit(workout)"
                  class="px-3 py-1 rounded-full text-xs font-semibold bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200"
                >
                  {{ workout.deviceName }}
                </span>
                <span :class="getSourceBadgeClass(workout.source)">
                  {{ getWorkoutCredit(workout) }}
                </span>
              </div>
            </div>

            <!-- Key Stats Grid -->
            <div class="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div
                v-if="workout.trainingLoad"
                class="rounded-lg p-3 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800"
              >
                <UTooltip
                  :content="{ side: 'top' }"
                  :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
                  arrow
                >
                  <div
                    class="text-xs text-blue-600 dark:text-blue-400 mb-1 border-b border-dashed border-blue-300 dark:border-blue-700 inline-block cursor-help"
                  >
                    {{ t('workout_training_load') }}
                  </div>
                  <template #content>
                    <div class="text-left text-sm">{{ tt('training_load') }}</div>
                  </template>
                </UTooltip>
                <div class="text-xl font-bold text-blue-900 dark:text-blue-100">
                  {{ Math.round(workout.trainingLoad) }}
                </div>
              </div>
              <div
                v-if="workout.averageHr"
                class="rounded-lg p-3 bg-pink-50 dark:bg-pink-900/20 border border-pink-200 dark:border-pink-800"
              >
                <UTooltip
                  :content="{ side: 'top' }"
                  :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
                  arrow
                >
                  <div
                    class="text-xs text-pink-600 dark:text-pink-400 mb-1 border-b border-dashed border-pink-300 dark:border-pink-700 inline-block cursor-help"
                  >
                    {{ t('workout_avg_hr') }}
                  </div>
                  <template #content>
                    <div class="text-left text-sm">{{ tt('avg_hr') }}</div>
                  </template>
                </UTooltip>
                <div class="text-xl font-bold text-pink-900 dark:text-pink-100">
                  {{ workout.averageHr }} <span class="text-sm">bpm</span>
                </div>
              </div>
              <div
                v-if="workout.averageWatts"
                class="rounded-lg p-3 bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-800"
              >
                <UTooltip
                  :content="{ side: 'top' }"
                  :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
                  arrow
                >
                  <div
                    class="text-xs text-purple-600 dark:text-purple-400 mb-1 border-b border-dashed border-purple-300 dark:border-purple-700 inline-block cursor-help"
                  >
                    {{ t('workout_avg_power') }}
                  </div>
                  <template #content>
                    <div class="text-left text-sm">{{ tt('avg_power') }}</div>
                  </template>
                </UTooltip>
                <div class="text-xl font-bold text-purple-900 dark:text-purple-100">
                  {{ workout.averageWatts }}<span class="text-sm">W</span>
                </div>
              </div>
              <div
                v-if="workout.normalizedPower"
                class="rounded-lg p-3 bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-200 dark:border-indigo-800"
              >
                <UTooltip
                  :content="{ side: 'top' }"
                  :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
                  arrow
                >
                  <div
                    class="text-xs text-indigo-600 dark:text-indigo-400 mb-1 border-b border-dashed border-indigo-300 dark:border-indigo-700 inline-block cursor-help"
                  >
                    {{ t('workout_norm_power') }}
                  </div>
                  <template #content>
                    <div class="text-left text-sm">{{ tt('norm_power') }}</div>
                  </template>
                </UTooltip>
                <div class="text-xl font-bold text-indigo-900 dark:text-indigo-100">
                  {{ workout.normalizedPower }}<span class="text-sm">W</span>
                </div>
              </div>
            </div>

            <div
              v-if="workout.description"
              class="mt-4 p-4 bg-gray-50 dark:bg-gray-800/50 rounded-lg"
            >
              <p class="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                {{ workout.description }}
              </p>
            </div>
          </div>
        </div>

        <!-- Performance Scores Card - 1/3 -->
        <div class="lg:col-span-1">
          <div
            v-if="
              workout.overallScore ||
              workout.technicalScore ||
              workout.effortScore ||
              workout.pacingScore ||
              workout.executionScore
            "
            class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 border border-gray-200 dark:border-gray-700 h-full"
          >
            <h2 class="text-lg font-bold text-gray-900 dark:text-white mb-4">
              {{ t('workout_performance_scores') }}
            </h2>
            <div style="height: 200px">
              <PerformanceScoreChart
                :scores="{
                  overall: workout.overallScore,
                  technical: workout.technicalScore,
                  effort: workout.effortScore,
                  pacing: workout.pacingScore,
                  execution: workout.executionScore
                }"
              />
            </div>
          </div>
        </div>
      </div>

      <!-- Training Impact Section (TSS, CTL, ATL, TSB) -->
      <div
        v-if="hasTrainingMetrics(workout)"
        class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 border border-gray-200 dark:border-gray-700"
      >
        <h2 class="text-xl font-bold text-gray-900 dark:text-white mb-6">
          {{ t('workout_training_impact') }}
        </h2>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <!-- TSS -->
          <div
            class="p-4 rounded-lg bg-blue-50 dark:bg-blue-900/20 border border-blue-100 dark:border-blue-800"
          >
            <div class="flex items-center justify-between mb-2">
              <UTooltip
                :content="{ side: 'top' }"
                :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
                arrow
              >
                <span
                  class="text-sm font-medium text-blue-700 dark:text-blue-300 border-b border-dashed border-blue-300 dark:border-blue-700 cursor-help"
                  >{{ t('workout_tss_load') }}</span
                >
                <template #content>
                  <div class="text-left text-sm">{{ tt('tss_load') }}</div>
                </template>
              </UTooltip>
            </div>
            <div class="text-2xl font-bold text-blue-900 dark:text-blue-100">
              {{ Math.round(workout.tss || workout.trainingLoad || 0) }}
            </div>
          </div>

          <!-- CTL (Fitness) -->
          <div
            class="p-4 rounded-lg bg-green-50 dark:bg-green-900/20 border border-green-100 dark:border-green-800"
          >
            <div class="flex items-center justify-between mb-2">
              <UTooltip
                :content="{ side: 'top' }"
                :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
                arrow
              >
                <span
                  class="text-sm font-medium text-green-700 dark:text-green-300 border-b border-dashed border-green-300 dark:border-green-700 cursor-help"
                  >{{ t('workout_fitness_ctl') }}</span
                >
                <template #content>
                  <div class="text-left text-sm">{{ tt('fitness_ctl') }}</div>
                </template>
              </UTooltip>
            </div>
            <div class="text-2xl font-bold text-green-900 dark:text-green-100">
              {{ workout.ctl ? Math.round(workout.ctl) : '-' }}
            </div>
          </div>

          <!-- ATL (Fatigue) -->
          <div
            class="p-4 rounded-lg bg-orange-50 dark:bg-orange-900/20 border border-orange-100 dark:border-orange-800"
          >
            <div class="flex items-center justify-between mb-2">
              <UTooltip
                :content="{ side: 'top' }"
                :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
                arrow
              >
                <span
                  class="text-sm font-medium text-orange-700 dark:text-orange-300 border-b border-dashed border-orange-300 dark:border-orange-700 cursor-help"
                  >{{ t('workout_fatigue_atl') }}</span
                >
                <template #content>
                  <div class="text-left text-sm">{{ tt('fatigue_atl') }}</div>
                </template>
              </UTooltip>
            </div>
            <div class="text-2xl font-bold text-orange-900 dark:text-orange-100">
              {{ workout.atl ? Math.round(workout.atl) : '-' }}
            </div>
          </div>

          <!-- TSB (Form) -->
          <div class="p-4 rounded-lg" :class="getFormClass(calculateForm(workout))">
            <div class="flex items-center justify-between mb-2">
              <UTooltip
                :content="{ side: 'top' }"
                :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
                arrow
              >
                <span
                  class="text-sm font-medium opacity-80 border-b border-dashed border-gray-400 cursor-help"
                  >{{ t('workout_form_tsb') }}</span
                >
                <template #content>
                  <div class="text-left text-sm">{{ tt('form_tsb') }}</div>
                </template>
              </UTooltip>
            </div>
            <div class="text-2xl font-bold">
              {{ calculateForm(workout) !== null ? calculateForm(workout) : '-' }}
            </div>
          </div>
        </div>
      </div>

      <!-- Plan Adherence (if linked) -->
      <div v-if="workout.plannedWorkout" class="mb-6">
        <PlanAdherence
          :adherence="workout.planAdherence"
          :regenerating="false"
          :planned-workout="workout.plannedWorkout"
          :read-only="true"
        />
      </div>

      <!-- AI Analysis Section -->
      <div
        v-if="workout.aiAnalysisJson"
        class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 border border-gray-200 dark:border-gray-700"
      >
        <div class="flex items-center gap-2 mb-4">
          <UIcon name="i-heroicons-sparkles" class="w-5 h-5 text-primary-500" />
          <h2 class="text-lg font-bold text-gray-900 dark:text-white">
            {{ t('workout_ai_analysis') }}
          </h2>
        </div>

        <!-- Executive Summary -->
        <div
          class="bg-gradient-to-r from-blue-50 to-indigo-50 dark:from-blue-900/20 dark:to-indigo-900/20 rounded-lg p-6 border border-blue-200 dark:border-blue-800 mb-6"
        >
          <h3
            class="text-base font-semibold text-blue-900 dark:text-blue-100 mb-4 flex items-center gap-2"
          >
            <UIcon name="i-heroicons-light-bulb" class="w-5 h-5" />
            {{ t('workout_quick_take') }}
          </h3>
          <p class="text-base text-gray-800 dark:text-gray-200 leading-relaxed">
            {{ workout.aiAnalysisJson.executive_summary }}
          </p>
        </div>

        <!-- Analysis Sections -->
        <div v-if="workout.aiAnalysisJson.sections" class="grid grid-cols-1 gap-4">
          <div
            v-for="(section, index) in workout.aiAnalysisJson.sections"
            :key="index"
            class="bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden"
          >
            <div
              class="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between"
            >
              <h3 class="text-lg font-semibold text-gray-900 dark:text-white">
                {{ section.title }}
              </h3>
              <span :class="getStatusBadgeClass(section.status)">
                {{ section.status_label || section.status }}
              </span>
            </div>
            <div class="px-6 py-4">
              <ul class="space-y-2">
                <li
                  v-for="(point, pIndex) in section.analysis_points"
                  :key="pIndex"
                  class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300"
                >
                  <UIcon
                    name="i-heroicons-chevron-right"
                    class="w-4 h-4 mt-0.5 text-primary-500 flex-shrink-0"
                  />
                  <span>{{ point }}</span>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <!-- Strengths & Weaknesses -->
        <div
          v-if="workout.aiAnalysisJson.strengths || workout.aiAnalysisJson.weaknesses"
          class="grid grid-cols-1 md:grid-cols-2 gap-4 mt-6"
        >
          <!-- Strengths -->
          <div
            v-if="workout.aiAnalysisJson.strengths && workout.aiAnalysisJson.strengths.length > 0"
            class="bg-green-50 dark:bg-green-900/20 rounded-lg p-6 border border-green-200 dark:border-green-800"
          >
            <h3
              class="text-lg font-semibold text-green-900 dark:text-green-100 mb-3 flex items-center gap-2"
            >
              <UIcon name="i-heroicons-check-circle" class="w-5 h-5" />
              {{ t('workout_strengths') }}
            </h3>
            <ul class="space-y-2">
              <li
                v-for="(strength, index) in workout.aiAnalysisJson.strengths"
                :key="index"
                class="flex items-start gap-2 text-sm text-green-800 dark:text-green-200"
              >
                <UIcon name="i-heroicons-plus-circle" class="w-4 h-4 mt-0.5 flex-shrink-0" />
                <span>{{ strength }}</span>
              </li>
            </ul>
          </div>

          <!-- Weaknesses -->
          <div
            v-if="workout.aiAnalysisJson.weaknesses && workout.aiAnalysisJson.weaknesses.length > 0"
            class="bg-orange-50 dark:bg-orange-900/20 rounded-lg p-6 border border-orange-200 dark:border-orange-800"
          >
            <h3
              class="text-lg font-semibold text-orange-900 dark:text-orange-100 mb-3 flex items-center gap-2"
            >
              <UIcon name="i-heroicons-exclamation-triangle" class="w-5 h-5" />
              {{ t('workout_areas_improve') }}
            </h3>
            <ul class="space-y-2">
              <li
                v-for="(weakness, index) in workout.aiAnalysisJson.weaknesses"
                :key="index"
                class="flex items-start gap-2 text-sm text-orange-800 dark:text-orange-200"
              >
                <UIcon name="i-heroicons-arrow-trending-up" class="w-4 h-4 mt-0.5 flex-shrink-0" />
                <span>{{ weakness }}</span>
              </li>
            </ul>
          </div>
        </div>
      </div>

      <!-- Power Curve Section (for activities with power data) -->
      <div
        v-if="shouldShowPowerCurve(workout)"
        class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 border border-gray-200 dark:border-gray-700"
      >
        <h2 class="text-xl font-bold text-gray-900 dark:text-white mb-4">
          {{ t('workout_power_curve') }}
        </h2>
        <PowerCurveChart :workout-id="workout.id" :public-token="token" />
      </div>

      <!-- Interval Analysis Section -->
      <div
        v-if="shouldShowPacing(workout)"
        class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 border border-gray-200 dark:border-gray-700"
      >
        <h2 class="text-xl font-bold text-gray-900 dark:text-white mb-4">
          {{ t('workout_intervals') }}
        </h2>
        <IntervalsAnalysis :workout-id="workout.id" :public-token="token" />
      </div>

      <!-- Advanced Analytics Section -->
      <div
        v-if="shouldShowPacing(workout)"
        class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 border border-gray-200 dark:border-gray-700"
      >
        <h2 class="text-xl font-bold text-gray-900 dark:text-white mb-4">
          {{ t('workout_advanced_analytics') }}
        </h2>
        <AdvancedWorkoutMetrics :workout-id="workout.id" :public-token="token" />
      </div>

      <!-- Pacing Analysis Section -->
      <div
        v-if="shouldShowPacing(workout)"
        class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 border border-gray-200 dark:border-gray-700"
      >
        <h2 class="text-xl font-bold text-gray-900 dark:text-white mb-4">
          {{ t('workout_pacing') }}
        </h2>
        <PacingAnalysis :workout-id="workout.id" :public-token="token" />
      </div>

      <!-- Timeline Visualization -->
      <div
        v-if="shouldShowPacing(workout)"
        class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 border border-gray-200 dark:border-gray-700"
      >
        <h2 class="text-xl font-bold text-gray-900 dark:text-white mb-4">
          {{ t('workout_timeline') }}
        </h2>
        <WorkoutTimeline :workout-id="workout.id" :public-token="token" />
      </div>

      <!-- Zone Distribution Visualization -->
      <div
        v-if="shouldShowPacing(workout)"
        class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 border border-gray-200 dark:border-gray-700"
      >
        <h2 class="text-xl font-bold text-gray-900 dark:text-white mb-4">
          {{ t('workout_zones') }}
        </h2>
        <ZoneChart
          :workout-id="workout.id"
          :public-token="token"
          :activity-type="workout.type"
          :stream-data="workout.streams"
        />
      </div>

      <!-- Efficiency Metrics Section -->
      <EfficiencyMetricsCard
        v-if="hasEfficiencyMetrics(workout)"
        :metrics="{
          variabilityIndex: workout.variabilityIndex,
          efficiencyFactor: workout.efficiencyFactor,
          decoupling: workout.decoupling,
          powerHrRatio: workout.powerHrRatio,
          polarizationIndex: workout.polarizationIndex,
          lrBalance: workout.lrBalance
        }"
      />

      <!-- Detailed Metrics Section -->
      <div
        v-if="availableMetrics.length > 0"
        class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 border border-gray-200 dark:border-gray-700"
      >
        <h3 class="text-lg font-semibold text-gray-900 dark:text-white mb-4">
          {{ t('workout_detailed_metrics') }}
        </h3>
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3">
          <div
            v-for="metric in availableMetrics"
            :key="metric.key"
            class="flex justify-between py-2 border-b border-gray-100 dark:border-gray-700"
          >
            <UTooltip
              :content="{ side: 'top' }"
              :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
              arrow
            >
              <span
                class="text-sm text-gray-600 dark:text-gray-400 border-b border-dashed border-gray-300 dark:border-gray-600 cursor-help"
                >{{ t(`workout_metric_${metric.key}`) }}</span
              >
              <template #content>
                <div class="text-left text-sm">
                  {{ metricTooltipKeys[metric.label] ? tt(metricTooltipKeys[metric.label]!) : '' }}
                </div>
              </template>
            </UTooltip>
            <span class="text-sm font-medium text-gray-900 dark:text-white">{{
              metric.value
            }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { getGarminCredit } from '#shared/garmin'
  import { getWorkoutCredit } from '~/utils/workout-source'
  import { getAnalysisStatusClass } from '~/utils/analysis-status'
  import PlanAdherence from '~/components/workouts/PlanAdherence.vue'

  const { t } = useTranslate('share')
  const { t: tt } = useTranslate('workout-tooltips')
  const { formatLocalizedDate } = useLocalizedDate()

  const { timezone } = useFormat()

  // Public share page - accessible to everyone (authenticated or not)
  definePageMeta({
    layout: 'share'
  })

  const route = useRoute()
  const token = route.params.token as string

  const {
    data: workout,
    pending: loading,
    error: fetchError
  } = (await useAsyncData<any>(`share-workout-${token}`, () =>
    ($fetch as any)(`/api/share/workouts/${token}`)
  )) as any

  const error = computed(() => {
    if (fetchError.value) {
      return fetchError.value.data?.message || t.value('workout_load_failed')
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
      timeZone: timezone.value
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
  const imageUrl = `${siteUrl}/api/share/workouts/${token}/image`

  useHead({
    title: pageTitle,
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
          JSON.stringify({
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

  function getSourceBadgeClass(source: string) {
    const baseClass = 'px-3 py-1 rounded-full text-xs font-semibold'
    if (source === 'intervals')
      return `${baseClass} bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200`
    if (source === 'whoop')
      return `${baseClass} bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200`
    if (source === 'strava')
      return `${baseClass} bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200`
    return `${baseClass} bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200`
  }

  function getStatusBadgeClass(status?: string | null) {
    return `px-3 py-1 rounded-full text-xs font-semibold ${getAnalysisStatusClass(status)}`
  }

  function shouldShowPowerCurve(w: any) {
    if (!w) return false
    // Show power curve if workout has stream data and power metrics
    return w.streams && (w.averageWatts || w.maxWatts)
  }

  function shouldShowPacing(w: any) {
    if (!w) return false
    // Show timeline and pacing if workout has stream data
    return w.streams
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
    return (w.tss !== null || w.trainingLoad !== null) && (w.ctl !== null || w.atl !== null)
  }

  function calculateForm(w: any) {
    if (!w || w.ctl === null || w.atl === null) return null
    return Math.round(w.ctl - w.atl)
  }

  function getFormClass(form: number | null) {
    if (form === null)
      return 'bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-500'

    if (form >= 25)
      return 'bg-blue-50 dark:bg-blue-900/20 border border-blue-100 dark:border-blue-800 text-blue-900 dark:text-blue-100'
    if (form >= 5)
      return 'bg-green-50 dark:bg-green-900/20 border border-green-100 dark:border-green-800 text-green-900 dark:text-green-100'
    if (form >= -10)
      return 'bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white'
    if (form >= -30)
      return 'bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-100 dark:border-yellow-800 text-yellow-900 dark:text-yellow-100'
    return 'bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-800 text-red-900 dark:text-red-100'
  }

  // Available metrics computed property - only shows non-null values
  const availableMetrics = computed(() => {
    if (!workout.value) return []

    const metrics: Array<{ key: string; label: string; value: string }> = []
    const w = workout.value

    // Power metrics
    if (w.averageWatts)
      metrics.push({ key: 'avgPower', label: 'Average Power', value: `${w.averageWatts}W` })
    if (w.maxWatts) metrics.push({ key: 'maxPower', label: 'Max Power', value: `${w.maxWatts}W` })
    if (w.normalizedPower)
      metrics.push({ key: 'np', label: 'Normalized Power', value: `${w.normalizedPower}W` })
    if (w.weightedAvgWatts)
      metrics.push({ key: 'wap', label: 'Weighted Avg Power', value: `${w.weightedAvgWatts}W` })

    // Heart rate metrics
    if (w.maxHr) metrics.push({ key: 'maxHr', label: 'Max HR', value: `${w.maxHr} bpm` })

    // Cadence metrics
    if (w.averageCadence)
      metrics.push({ key: 'avgCad', label: 'Average Cadence', value: `${w.averageCadence} rpm` })
    if (w.maxCadence)
      metrics.push({ key: 'maxCad', label: 'Max Cadence', value: `${w.maxCadence} rpm` })

    // Advanced metrics
    if (w.variabilityIndex)
      metrics.push({ key: 'vi', label: 'Variability Index', value: w.variabilityIndex.toFixed(3) })
    if (w.powerHrRatio)
      metrics.push({ key: 'phr', label: 'Power/HR Ratio', value: w.powerHrRatio.toFixed(2) })
    if (w.efficiencyFactor)
      metrics.push({ key: 'ef', label: 'Efficiency Factor', value: w.efficiencyFactor.toFixed(2) })
    if (w.decoupling)
      metrics.push({ key: 'dec', label: 'Decoupling', value: `${w.decoupling.toFixed(1)}%` })
    if (w.polarizationIndex)
      metrics.push({
        key: 'pi',
        label: 'Polarization Index',
        value: w.polarizationIndex.toFixed(2)
      })
    if (w.lrBalance)
      metrics.push({ key: 'lr', label: 'L/R Balance', value: `${w.lrBalance.toFixed(1)}%` })

    // Training status
    if (w.ctl) metrics.push({ key: 'ctl', label: 'CTL (Fitness)', value: w.ctl.toFixed(1) })
    if (w.atl) metrics.push({ key: 'atl', label: 'ATL (Fatigue)', value: w.atl.toFixed(1) })
    if (w.ftp) metrics.push({ key: 'ftp', label: 'FTP at Time', value: `${w.ftp}W` })

    // Subjective metrics
    if (w.rpe) metrics.push({ key: 'rpe', label: 'RPE', value: `${w.rpe}/10` })
    if (w.sessionRpe) metrics.push({ key: 'srpe', label: 'Session RPE', value: `${w.sessionRpe}` })
    if (w.feel) metrics.push({ key: 'feel', label: 'Feel', value: `${w.feel}/5` })
    if (w.trimp) metrics.push({ key: 'trimp', label: 'TRIMP', value: `${w.trimp}` })

    // Environment
    if (w.avgTemp !== null && w.avgTemp !== undefined)
      metrics.push({ key: 'temp', label: 'Avg Temperature', value: `${w.avgTemp.toFixed(1)}°C` })
    if (w.trainer !== null && w.trainer !== undefined)
      metrics.push({
        key: 'trainer',
        label: 'Indoor Trainer',
        value: w.trainer ? t.value('workout_yes') : t.value('workout_no')
      })

    return metrics
  })
</script>
