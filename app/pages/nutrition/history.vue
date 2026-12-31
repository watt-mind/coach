<template>
  <UDashboardPanel id="nutrition">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }" :title="t('history_page_title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <div class="flex gap-3">
            <DashboardTriggerMonitorButton />
            <UButton
              to="/nutrition"
              icon="i-ph-pulse-bold"
              color="neutral"
              variant="outline"
              size="sm"
              class="max-sm:hidden"
            >
              {{ t('history_nav_strategy') }}
            </UButton>
            <UButton
              :loading="generatingExplanations"
              color="primary"
              variant="solid"
              icon="i-ph-sparkle-bold"
              size="sm"
              class="max-sm:hidden"
              @click="
                () => {
                  void generateExplanations()
                }
              "
            >
              {{ t('history_nav_insights') }}
            </UButton>
            <UButton
              :loading="analyzingNutrition"
              :disabled="loading"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-ph-sparkle-bold"
              class="max-sm:hidden"
              @click="
                () => {
                  void analyzeAllNutrition()
                }
              "
            >
              {{ t('history_nav_analyze') }}
            </UButton>
            <UDropdownMenu :items="mobileActions">
              <UButton
                icon="i-ph-dots-three-bold"
                color="neutral"
                variant="ghost"
                class="sm:hidden"
                :loading="generatingExplanations || analyzingNutrition"
                :aria-label="$t({ key: 'navbar_more_actions', ns: 'common' })"
              />
            </UDropdownMenu>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-4 sm:space-y-6">
        <!-- Page Header -->
        <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
          {{ $t({ key: 'navigation_search_nutrition_history', ns: 'common' }) }}
        </h1>

        <UAlert
          v-if="loadFailed"
          color="error"
          variant="soft"
          icon="i-ph-warning-circle-bold"
          :title="t('history_fetch_error_desc')"
          :actions="[
            {
              label: t('history_retry'),
              color: 'neutral',
              variant: 'outline',
              onClick: () => void fetchNutrition()
            }
          ]"
        />

        <UCard v-else-if="isEmpty">
          <p class="text-base text-default">{{ t('history_empty') }}</p>
          <div class="mt-3 flex flex-wrap gap-2">
            <UButton color="primary" to="/nutrition">{{ t('log_food') }}</UButton>
            <UButton color="neutral" variant="outline" to="/settings/apps">
              {{ t('history_connect') }}
            </UButton>
          </div>
        </UCard>

        <template v-else>
          <!-- Summary Stats -->
          <div class="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
            <UiStatCard
              :label="t('history_stat_total_days')"
              :value="totalNutrition"
              icon="i-ph-calendar-blank-bold"
              :loading="loading"
            />
            <UiStatCard
              :label="t('history_stat_analyzed')"
              :value="analyzedNutrition"
              icon="i-ph-sparkle-bold"
              :loading="loading"
            />
            <UiStatCard
              :label="t('history_stat_avg_score')"
              :value="avgScore !== null ? formatNumber(avgScore, 1) : '-'"
              icon="i-ph-star-bold"
              :loading="loading"
            />
            <UiStatCard
              :label="t('history_stat_avg_calories')"
              :value="avgCalories ? formatNumber(avgCalories) : '-'"
              icon="i-ph-fire-bold"
              :loading="loading"
            />
          </div>

          <!-- Nutrition Quality Scores -->
          <div class="space-y-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-lg font-semibold text-highlighted">
                {{ t('history_quality_header') }}
              </h2>
              <USelect
                v-model="selectedPeriod"
                :aria-label="$t({ key: 'time_period', ns: 'a11y' })"
                :items="periodOptions"
                class="w-32 sm:w-36"
                size="sm"
              />
            </div>

            <div v-if="nutritionScoresLoading" class="space-y-6">
              <div
                class="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-5 max-lg:[&>:last-child]:col-span-2"
              >
                <UCard v-for="i in 5" :key="i">
                  <div class="space-y-2">
                    <USkeleton class="h-4 w-20" />
                    <USkeleton class="h-8 w-12" />
                  </div>
                </UCard>
              </div>
              <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div class="lg:col-span-2 space-y-4">
                  <USkeleton class="h-8 w-48" />
                  <USkeleton class="h-64 w-full" />
                </div>
                <div class="lg:col-span-1 space-y-4">
                  <USkeleton class="h-8 w-48" />
                  <USkeleton class="h-64 w-full" />
                </div>
              </div>
            </div>

            <UAlert
              v-else-if="nutritionTrendsError"
              color="error"
              variant="soft"
              icon="i-ph-warning-circle-bold"
              :title="t('history_trends_error_title')"
              :description="t('history_trends_error_desc')"
            >
              <template #actions>
                <UButton
                  color="error"
                  variant="soft"
                  size="xs"
                  icon="i-ph-arrows-clockwise-bold"
                  @click="
                    () => {
                      void refreshNutritionTrends()
                    }
                  "
                >
                  {{ t('history_retry') }}
                </UButton>
              </template>
            </UAlert>

            <div v-else-if="nutritionTrendsData" class="space-y-6">
              <!-- Score Cards -->
              <div
                class="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-5 max-lg:[&>:last-child]:col-span-2"
              >
                <ScoreCard
                  :title="t('score_overall')"
                  :score="nutritionTrendsData.summary?.avgOverall"
                  icon="i-ph-star-bold"
                  color="yellow"
                  compact
                  :explanation="t('score_explanation_hint')"
                  @click="
                    () =>
                      nutritionTrendsData &&
                      openNutritionModal(
                        'overall',
                        nutritionTrendsData.summary?.avgOverall,
                        'yellow'
                      )
                  "
                />
                <ScoreCard
                  :title="t('score_macro_balance')"
                  :score="nutritionTrendsData.summary?.avgMacroBalance"
                  icon="i-ph-scales-bold"
                  color="blue"
                  compact
                  :explanation="t('score_explanation_hint')"
                  @click="
                    () =>
                      nutritionTrendsData &&
                      openNutritionModal(
                        'macroBalance',
                        nutritionTrendsData.summary?.avgMacroBalance,
                        'blue'
                      )
                  "
                />
                <ScoreCard
                  :title="t('score_quality')"
                  :score="nutritionTrendsData.summary?.avgQuality"
                  icon="i-ph-star-bold"
                  color="green"
                  compact
                  :explanation="t('score_explanation_hint')"
                  @click="
                    () =>
                      nutritionTrendsData &&
                      openNutritionModal(
                        'quality',
                        nutritionTrendsData.summary?.avgQuality,
                        'green'
                      )
                  "
                />
                <ScoreCard
                  :title="t('score_adherence')"
                  :score="nutritionTrendsData.summary?.avgAdherence"
                  icon="i-ph-seal-check-bold"
                  color="purple"
                  compact
                  :explanation="t('score_explanation_hint')"
                  @click="
                    () =>
                      nutritionTrendsData &&
                      openNutritionModal(
                        'adherence',
                        nutritionTrendsData.summary?.avgAdherence,
                        'purple'
                      )
                  "
                />
                <ScoreCard
                  :title="t('score_hydration')"
                  :score="nutritionTrendsData.summary?.avgHydration"
                  icon="i-ph-flask-bold"
                  color="cyan"
                  compact
                  :explanation="t('score_explanation_hint')"
                  @click="
                    () =>
                      nutritionTrendsData &&
                      openNutritionModal(
                        'hydration',
                        nutritionTrendsData.summary?.avgHydration,
                        'cyan'
                      )
                  "
                />
              </div>

              <!-- Trend Chart and Radar Chart Side by Side -->
              <div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
                <!-- Score Trends (2/3 width) -->
                <div class="lg:col-span-2">
                  <UiFold :title="t('fueling_trajectory')" open>
                    <div class="h-[300px]">
                      <ClientOnly>
                        <TrendChart :data="nutritionTrendsData.nutrition" type="nutrition" />
                      </ClientOnly>
                    </div>
                  </UiFold>
                </div>

                <!-- Current Balance (1/3 width) -->
                <div class="lg:col-span-1">
                  <UiFold :title="tPerformance('score_balance')" open="desktop">
                    <div class="h-[300px]">
                      <ClientOnly>
                        <RadarChart
                          :scores="{
                            overall: nutritionTrendsData.summary?.avgOverall,
                            macroBalance: nutritionTrendsData.summary?.avgMacroBalance,
                            quality: nutritionTrendsData.summary?.avgQuality,
                            adherence: nutritionTrendsData.summary?.avgAdherence,
                            hydration: nutritionTrendsData.summary?.avgHydration
                          }"
                          type="nutrition"
                        />
                      </ClientOnly>
                    </div>
                  </UiFold>
                </div>
              </div>
            </div>
          </div>

          <!-- Score Detail Modal -->
          <ScoreDetailModal
            v-model="showModal"
            :title="modalData.title"
            :score="modalData.score"
            :explanation="modalData.explanation"
            :analysis-data="modalData.analysisData"
            :color="modalData.color"
          />

          <!-- Charts Section -->
          <div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
            <!-- Calorie Tracking Chart -->
            <UiFold :title="t('calorie_tracking')" open="desktop">
              <div class="h-64">
                <USkeleton v-if="loading" class="size-full" />
                <ClientOnly v-else-if="hasCalorieData">
                  <Line :data="calorieTrackingData" :options="lineChartOptions" />
                </ClientOnly>
                <p v-else class="flex h-full items-center justify-center text-sm text-muted">
                  {{ t('chart_empty') }}
                </p>
              </div>
            </UiFold>

            <!-- Macro Distribution Chart -->
            <UiFold :title="t('macro_distribution')" open="desktop">
              <div class="h-64">
                <USkeleton v-if="loading" class="size-full" />
                <ClientOnly v-else-if="hasMacroData">
                  <Doughnut :data="macroDistributionData" :options="doughnutChartOptions" />
                </ClientOnly>
                <p v-else class="flex h-full items-center justify-center text-sm text-muted">
                  {{ t('chart_empty') }}
                </p>
              </div>
            </UiFold>

            <!-- Hydration Chart -->
            <UiFold :title="t('hydration_tracking')" open="desktop">
              <div class="h-64">
                <USkeleton v-if="loading" class="size-full" />
                <ClientOnly v-else-if="hasHydrationData">
                  <Bar :data="hydrationData" :options="barChartOptions" />
                </ClientOnly>
                <p v-else class="flex h-full items-center justify-center text-sm text-muted">
                  {{ t('chart_empty') }}
                </p>
              </div>
            </UiFold>
          </div>

          <!-- Filters -->
          <div class="grid grid-cols-2 gap-3 sm:max-w-md">
            <UFormField :label="t('history_filter_analysis')">
              <USelect
                v-model="filterAnalysis"
                :items="analysisStatusOptions"
                :placeholder="t('history_filter_all_status')"
                :ui="{ placeholder: 'text-default' }"
                size="sm"
              />
            </UFormField>
            <UFormField :label="t('history_filter_calories')">
              <USelect
                v-model="filterCalories"
                :items="calorieStatusOptions"
                :placeholder="t('history_filter_all')"
                :ui="{ placeholder: 'text-default' }"
                size="sm"
              />
            </UFormField>
          </div>

          <!-- Nutrition Table -->
          <div class="overflow-hidden rounded-xl border border-default bg-default">
            <div class="overflow-x-auto">
              <table class="min-w-full divide-y divide-default">
                <thead class="bg-muted border-b border-default">
                  <tr>
                    <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                      {{ t('history_table_date') }}
                    </th>
                    <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                      {{ t('history_table_calories') }}
                    </th>
                    <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                      {{ t('history_table_protein') }}
                    </th>
                    <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                      {{ t('history_table_carbs') }}
                    </th>
                    <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                      {{ t('history_table_fat') }}
                    </th>
                    <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                      {{ t('history_table_water') }}
                    </th>
                    <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                      {{ t('history_table_score') }}
                    </th>
                    <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                      {{ t('history_table_analysis') }}
                    </th>
                  </tr>
                </thead>
                <tbody v-if="loading" class="bg-default divide-y divide-default">
                  <tr v-for="i in 10" :key="i">
                    <td v-for="j in 8" :key="j" class="px-4 py-4">
                      <USkeleton class="h-4 w-full" />
                    </td>
                  </tr>
                </tbody>
                <tbody v-else-if="filteredNutrition.length === 0" class="bg-default">
                  <tr>
                    <td colspan="8" class="p-8 text-center text-toned">
                      {{ t('history_no_match') }}
                    </td>
                  </tr>
                </tbody>
                <tbody v-else class="bg-default divide-y divide-default">
                  <tr
                    v-for="nutrition in paginatedNutrition"
                    :key="nutrition.id"
                    data-mouse-shortcut
                    class="cursor-pointer hover:bg-muted transition-colors"
                    @click="
                      () => {
                        void navigateToNutrition(nutrition.id)
                      }
                    "
                  >
                    <td class="px-4 py-4 whitespace-nowrap text-sm text-highlighted">
                      <NuxtLink
                        :to="`/nutrition/${nutrition.id}`"
                        class="hover:underline"
                        @click.stop
                      >
                        {{ formatDate(nutrition.date) }}
                      </NuxtLink>
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap text-sm text-toned">
                      <span v-if="nutrition.calories">
                        {{ formatNumber(nutrition.calories) }}
                        <span v-if="nutrition.caloriesGoal" class="text-xs text-muted">
                          / {{ formatNumber(nutrition.caloriesGoal) }} kcal
                        </span>
                      </span>
                      <span v-else class="text-muted">-</span>
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap text-sm text-toned">
                      {{ formatMacro(nutrition, 'protein') }}
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap text-sm text-toned">
                      {{ formatMacro(nutrition, 'carbs') }}
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap text-sm text-toned">
                      {{ formatMacro(nutrition, 'fat') }}
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap text-sm text-toned">
                      {{
                        nutrition.waterMl ? formatNumber(nutrition.waterMl / 1000, 1) + ' L' : '-'
                      }}
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap text-sm">
                      <span
                        v-if="(nutrition as any).overallScore"
                        :class="getScoreBadgeClass((nutrition as any).overallScore)"
                      >
                        {{ (nutrition as any).overallScore }}/10
                      </span>
                      <span v-else class="text-muted">-</span>
                    </td>
                    <td class="px-4 py-4 whitespace-nowrap text-sm">
                      <span
                        :class="getAnalysisStatusBadgeClass((nutrition as any).aiAnalysisStatus)"
                      >
                        {{ getAnalysisStatusLabel((nutrition as any).aiAnalysisStatus) }}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <!-- Pagination -->
            <div
              v-if="filteredNutrition.length > itemsPerPage"
              class="px-4 py-4 border-t border-default bg-muted"
            >
              <div class="flex flex-col-reverse sm:flex-row items-center justify-between gap-4">
                <div class="text-xs font-medium text-muted text-center sm:text-left">
                  {{
                    t('showing_entries', {
                      from: (currentPage - 1) * itemsPerPage + 1,
                      to: Math.min(currentPage * itemsPerPage, filteredNutrition.length),
                      total: filteredNutrition.length
                    })
                  }}
                </div>
                <UPagination
                  v-model:page="currentPage"
                  :total="filteredNutrition.length"
                  :items-per-page="itemsPerPage"
                  @update:page="changePage"
                />
              </div>
            </div>
          </div>

          <!-- AI Recommendations Section -->
          <UCard v-if="!loading && allRecommendations.length > 0">
            <template #header>
              <div class="flex items-center gap-2">
                <UIcon name="i-ph-sparkle-bold" class="size-4 text-primary" />
                <h3 class="text-base font-semibold text-highlighted">
                  {{ t('ai_recs_title') }}
                </h3>
              </div>
            </template>

            <p class="mb-4 text-sm text-muted">
              {{ t('based_on_days', { days: selectedPeriod }) }}
            </p>

            <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              <div v-for="(rec, index) in allRecommendations" :key="index" class="space-y-1">
                <h4 class="text-sm font-semibold text-highlighted">{{ rec.title }}</h4>
                <p class="text-sm text-toned">{{ rec.description }}</p>
                <div class="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted">
                  <UBadge
                    :color="
                      rec.priority === 'high'
                        ? 'error'
                        : rec.priority === 'medium'
                          ? 'warning'
                          : 'neutral'
                    "
                    variant="subtle"
                    size="sm"
                  >
                    {{ tGoals(`card_priority_${rec.priority}`) }}
                  </UBadge>
                  {{ t('rec_from', { metric: metricLabel(rec.metric) }) }}
                </div>
              </div>
            </div>
          </UCard>
        </template>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { hasExplanationPeriod } from '~/utils/score-explanations'
  import { hasLoggedIntake, knownIntake } from '~~/shared/nutrition-intake'
  import { analyzeAllIdleToast } from '~/utils/analyze-all-toast'
  import { fetchAllPages } from '~/utils/fetch-all-pages'
  import { createLatestRequest } from '~/utils/latest-request'
  import { chartAlpha, chartColors } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
    ArcElement,
    Title,
    Tooltip,
    Legend,
    Filler
  } from 'chart.js'
  import { Line, Doughnut, Bar } from 'vue-chartjs'

  const { errorText } = useServerMessage()
  const { showQuotaPaywall } = useQuotaPaywall()
  const { formatDateUTC, getUserLocalDate } = useFormat()

  ChartJS.register(
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
    ArcElement,
    Title,
    Tooltip,
    Legend,
    Filler
  )

  definePageMeta({
    middleware: ['auth', 'nutrition-enabled'],
    layout: 'default'
  })

  const { t } = useTranslate('nutrition')
  const { t: tPerformance } = useTranslate('performance')
  const { t: tGoals } = useTranslate('goals')
  const { t: tWorkout } = useTranslate('workout')
  const { formatLocalizedDate } = useLocalizedDate()
  const { trackNutritionView, trackNutritionAnalyze, trackTabFilterChange } = useAnalytics()

  useHead({
    title: computed(() => t.value('history_page_title')),
    meta: [
      {
        name: 'description',
        content: t.value('history_meta_description')
      }
    ]
  })

  const theme = useTheme()
  const toast = useToast()
  const loading = usePageLoading('nutrition-history')
  const fetchPage = usePageFetch()
  const generatingExplanations = ref(false)
  const allNutrition = usePageState<any[]>('nutrition-history:allNutrition', () => [])
  const currentPage = ref(1)
  const itemsPerPage = 20

  // Background Task Monitoring
  const { refresh: refreshRuns } = useUserRuns()

  // Period selection for nutrition scores
  const selectedPeriod = ref<number | string>(30)
  const periodOptions = computed(() => [
    { label: t.value('history_period_7d'), value: 7 },
    { label: t.value('history_period_14d'), value: 14 },
    { label: t.value('history_period_30d'), value: 30 },
    { label: t.value('history_period_90d'), value: 90 },
    { label: t.value('history_period_ytd'), value: 'YTD' },
    { label: t.value('history_period_all'), value: 3650 }
  ])

  // Listeners
  const { isRunning: analyzingNutrition, start: startAnalyses } = useAnalysisBatch(
    'analyze-nutrition',
    {
      refresh: () => Promise.all([fetchNutrition(), refreshNutritionTrends()]),
      announce({ completed, failure, skipped }) {
        if (skipped) {
          toast.add({
            title: tWorkout.value('analyze_all_nothing_new'),
            color: 'info',
            icon: 'i-ph-info-bold'
          })
        }
        if (completed) {
          toast.add({
            title: t.value('history_analysis_complete_title'),
            description: t.value('history_analysis_complete_desc'),
            color: 'success',
            icon: 'i-ph-check-circle-bold'
          })
        }
        if (failure) {
          toast.add({
            title: t.value('history_analysis_failed_title'),
            description: failure.error?.message || t.value('detail_analyze_error_desc'),
            color: 'error',
            icon: 'i-ph-warning-circle-bold'
          })
        }
      }
    }
  )

  useScoreExplanationResults({
    async refresh() {
      generatingExplanations.value = false
      nutritionExplanations.value = {}
      await Promise.all([refreshNutritionTrends(), fetchAllRecommendations()])
    },
    ready() {
      toast.add({
        title: t.value('history_insights_ready_title'),
        description: t.value('history_insights_ready_desc'),
        color: 'success',
        icon: 'i-ph-sparkle-bold'
      })
    },
    failed(run) {
      toast.add({
        title: t.value('history_insights_failed_title'),
        description: run.error?.message || t.value('detail_analyze_error_desc'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    }
  })

  // Fetch nutrition score trends (renamed to avoid conflict with chart data)
  const {
    data: nutritionTrendsData,
    pending: nutritionScoresLoading,
    error: nutritionTrendsError,
    refresh: refreshNutritionTrends
  } = await usePageData<any>(
    () => `nutrition-trends:${selectedPeriod.value}`,
    () => fetchPage('/api/scores/nutrition-trends', { query: { days: selectedPeriod.value } })
  )

  // Opening the nutrition page stores a day with targets only, so a stored day is not enough.
  const isEmpty = computed(() => !loading.value && !allNutrition.value.some(hasLoggedIntake))

  // The three buttons of the bar don't fit on a phone.
  const mobileActions = computed(() => [
    {
      label: t.value('history_nav_strategy'),
      icon: 'i-ph-pulse-bold',
      to: '/nutrition'
    },
    {
      label: t.value('history_nav_insights'),
      icon: 'i-ph-sparkle-bold',
      onSelect: (): void => void generateExplanations()
    },
    {
      label: t.value('history_nav_analyze'),
      icon: 'i-ph-sparkle-bold',
      disabled: loading.value || analyzingNutrition.value,
      onSelect: (): void => void analyzeAllNutrition()
    }
  ])

  // Modal state
  const showModal = ref(false)
  const loadingExplanation = ref(false)
  const modalData = ref<{
    title: string
    score: number | null
    explanation: string | null
    analysisData?: any
    color?: 'gray' | 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'cyan'
  }>({
    title: '',
    score: null,
    explanation: null,
    analysisData: undefined,
    color: undefined
  })

  // Cache for explanations to avoid refetching
  const nutritionExplanations = ref<Record<string, any>>({})

  // Filters
  const filterAnalysis = ref<string | undefined>(undefined)
  const filterCalories = ref<string | undefined>(undefined)

  // Filter options
  const analysisStatusOptions = computed(() => [
    { label: t.value('history_filter_all_status'), value: undefined },
    { label: t.value('history_filter_completed'), value: 'COMPLETED' },
    { label: t.value('history_filter_pending'), value: 'PENDING' },
    { label: t.value('history_filter_processing'), value: 'PROCESSING' },
    { label: t.value('history_filter_not_started'), value: 'NOT_STARTED' }
  ])

  const calorieStatusOptions = computed(() => [
    { label: t.value('history_filter_all_calories'), value: undefined },
    { label: t.value('history_filter_over_goal'), value: 'over' },
    { label: t.value('history_filter_under_goal'), value: 'under' },
    { label: t.value('history_filter_met_goal'), value: 'met' }
  ])

  // Fetch all nutrition data
  const loadFailed = ref(false)

  // Each finished analysis reloads the history; an older, slower reload must not win.
  const historyRequest = createLatestRequest(() => null)

  async function fetchNutrition() {
    const isLatest = historyRequest.begin()
    loading.value = true
    loadFailed.value = false
    try {
      const today = formatDateUTC(getUserLocalDate(), 'yyyy-MM-dd')
      if (import.meta.server) {
        // A longer history would make the page itself slow to arrive, so the browser asks for it
        const limit = 501
        const { nutrition } = await fetchPage('/api/nutrition', {
          query: { limit, compact: true, endDate: today }
        })
        if (nutrition.length === limit) return false
        allNutrition.value = nutrition
        return
      }
      // Page through the whole history: days that only hold targets would fill a fixed limit
      const history = await fetchAllPages<any>(async (offset, limit) => {
        const response: any = await $fetch<any, string & {}>('/api/nutrition', {
          query: { limit, offset, compact: true, endDate: today }
        })
        return response.nutrition || []
      })
      if (isLatest()) allNutrition.value = history
    } catch (error) {
      if (import.meta.server) throw error
      console.error('Error fetching nutrition:', error)
      if (isLatest()) loadFailed.value = true
    } finally {
      if (isLatest()) loading.value = false
    }
  }

  // Computed properties
  const filteredNutrition = computed(() => {
    let nutrition = [...allNutrition.value]

    if (filterAnalysis.value) {
      if (filterAnalysis.value === 'NOT_STARTED') {
        nutrition = nutrition.filter((n) => {
          const status = (n as any).aiAnalysisStatus
          return !status || ['NOT_STARTED', 'OUTDATED', 'QUOTA_EXCEEDED'].includes(status)
        })
      } else {
        nutrition = nutrition.filter((n) => (n as any).aiAnalysisStatus === filterAnalysis.value)
      }
    }

    if (filterCalories.value) {
      nutrition = nutrition.filter((n) => {
        if (!n.calories || !n.caloriesGoal) return false
        const diff = n.calories - n.caloriesGoal
        if (filterCalories.value === 'over') return diff > 50
        if (filterCalories.value === 'under') return diff < -50
        if (filterCalories.value === 'met') return Math.abs(diff) <= 50
        return true
      })
    }

    return nutrition
  })

  // A day also has a row when only its targets were calculated, which the figures leave out
  const loggedNutrition = computed(() => allNutrition.value.filter(hasLoggedIntake))
  const totalNutrition = computed(() => loggedNutrition.value.length)
  const analyzedNutrition = computed(
    () => loggedNutrition.value.filter((n) => (n as any).aiAnalysisStatus === 'COMPLETED').length
  )
  const avgScore = computed(() => {
    const withScores = loggedNutrition.value.filter((n) => (n as any).overallScore)
    if (withScores.length === 0) return null
    return withScores.reduce((sum, n) => sum + (n as any).overallScore, 0) / withScores.length
  })
  const avgCalories = computed(() => {
    const withCalories = loggedNutrition.value.filter((n) => n.calories)
    if (withCalories.length === 0) return null
    return withCalories.reduce((sum, n) => sum + n.calories, 0) / withCalories.length
  })

  useClampedPage(currentPage, () => filteredNutrition.value.length, itemsPerPage)

  const paginatedNutrition = computed(() => {
    const start = (currentPage.value - 1) * itemsPerPage
    const end = start + itemsPerPage
    return filteredNutrition.value.slice(start, end)
  })

  // Functions
  function formatDate(date: string | Date) {
    // Handle date string properly to avoid timezone shifts
    // If it's a string in YYYY-MM-DD format, parse it as local date
    if (typeof date === 'string' && date.includes('-')) {
      const parts = date.split('-').map(Number)
      if (parts.length === 3) {
        const year = parts[0]
        const month = parts[1]
        const day = parts[2]
        if (year !== undefined && month !== undefined && day !== undefined) {
          return formatLocalizedDate(new Date(year, month - 1, day), {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
          })
        }
      }
    }
    return formatLocalizedDate(date, {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    })
  }

  function formatMacro(day: any, field: 'protein' | 'carbs' | 'fat') {
    const value = knownIntake(day, field)
    return value === null ? '-' : `${formatNumber(value)} g`
  }

  function getScoreBadgeClass(score: number) {
    const baseClass = 'px-2 py-1 rounded text-xs font-semibold'
    if (score >= 8) return `${baseClass} bg-success/10 text-success`
    if (score >= 6) return `${baseClass} bg-info/10 text-info`
    if (score >= 4) return `${baseClass} bg-warning/10 text-warning`
    return `${baseClass} bg-error/10 text-error`
  }

  function getAnalysisStatusBadgeClass(status: string | null | undefined) {
    const baseClass = 'px-2 py-1 rounded text-xs font-medium'
    if (status === 'COMPLETED') return `${baseClass} bg-success/10 text-success`
    if (status === 'PROCESSING') return `${baseClass} bg-info/10 text-info`
    if (status === 'PENDING') return `${baseClass} bg-warning/10 text-warning`
    if (status === 'FAILED') return `${baseClass} bg-error/10 text-error`
    if (status === 'SKIPPED_EMPTY') return `${baseClass} bg-muted text-muted`
    return `${baseClass} bg-muted text-muted`
  }

  function getAnalysisStatusLabel(status: string | null | undefined) {
    if (status === 'COMPLETED') return t.value('analysis_complete_label')
    if (status === 'PROCESSING') return t.value('analysis_processing_label')
    if (status === 'PENDING') return t.value('analysis_pending_label')
    if (status === 'FAILED') return t.value('analysis_failed_label')
    if (status === 'SKIPPED_EMPTY') return t.value('analysis_empty_label')
    return t.value('analysis_not_started_label')
  }

  function navigateToNutrition(id: string) {
    navigateTo(`/nutrition/${id}`)
  }

  function changePage(page: number) {
    currentPage.value = page
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function generateExplanations() {
    generatingExplanations.value = true
    try {
      await $fetch<any, string & {}>('/api/scores/generate-explanations', { method: 'POST' })
      refreshRuns()

      toast.add({
        title: t.value('history_insights_ready_title'),
        description: t.value('history_insights_generating_desc'),
        color: 'success',
        icon: 'i-ph-sparkle-bold'
      })

      // Clear the cache so fresh explanations will be fetched
      nutritionExplanations.value = {}
    } catch (error: any) {
      generatingExplanations.value = false
      if ((error?.statusCode ?? error?.status) === 429) {
        await showQuotaPaywall({ operation: 'score_explanations', reason: 'quota_exceeded' })
        return
      }
      toast.add({
        title: t.value('history_generation_failed_title'),
        description: errorText(error) || t.value('detail_analyze_error_desc'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    }
  }

  async function analyzeAllNutrition() {
    trackNutritionAnalyze('bulk')
    const isFiltered = filterAnalysis.value || filterCalories.value
    const body = isFiltered
      ? { nutritionIds: filteredNutrition.value.map(({ id }) => id) }
      : undefined
    try {
      const response = await startAnalyses(() =>
        $fetch<any, string & {}>('/api/nutrition/analyze-all', { method: 'POST', body })
      )
      if (!response.triggered) {
        const { key, color, icon } = analyzeAllIdleToast(response)
        toast.add({ title: tWorkout.value(key), color, icon })
        return
      }

      toast.add({
        title: t.value('history_analysis_started_title'),
        description: response.message,
        color: 'success',
        icon: 'i-ph-check-circle-bold'
      })
    } catch (error: any) {
      if (error.statusCode === 429 || error.status === 429) {
        const { showQuotaPaywall } = useQuotaPaywall()
        await showQuotaPaywall({
          operation: 'nutrition_analysis'
        })
        return
      }

      toast.add({
        title: t.value('history_analysis_failed_title'),
        description: errorText(error) || t.value('detail_analyze_error_desc'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    }
  }

  // The modal is shared: only the score opened last may fill it
  let latestModalRequest = 0

  // Handle nutrition aggregate score click - fetch from database or trigger generation
  async function openNutritionModal(metric: string, score: number | null, color?: string) {
    if (!score || !nutritionTrendsData.value) return

    modalData.value = {
      title: t.value(`title_${metric}`),
      score,
      explanation: t.value('loading_insights'),
      analysisData: undefined,
      color: color as any
    }
    showModal.value = true
    loadingExplanation.value = true
    let isGenerating = false
    const request = ++latestModalRequest
    const period = selectedPeriod.value

    if (!hasExplanationPeriod(period)) {
      modalData.value.explanation = t.value('explanation_period_unavailable')
      loadingExplanation.value = false
      return
    }

    const cacheKey = `${selectedPeriod.value}-${metric}-${score}`

    // Check memory cache first
    if (nutritionExplanations.value[cacheKey]) {
      modalData.value.analysisData = nutritionExplanations.value[cacheKey]
      modalData.value.explanation = null
      loadingExplanation.value = false
      return
    }

    try {
      // Fetch from database (or trigger generation if not available)
      const response: any = await $fetch<any, string & {}>('/api/scores/explanation', {
        query: {
          type: 'nutrition',
          period: selectedPeriod.value,
          metric,
          score
        }
      })

      if (request !== latestModalRequest) return

      if (response.cached && response.analysis) {
        // Explanation was found in database
        nutritionExplanations.value[cacheKey] = response.analysis
        modalData.value.analysisData = response.analysis
        modalData.value.explanation = null
      } else if (response.generating) {
        // Explanation is being generated - show message
        isGenerating = true
        modalData.value.explanation = t.value('generating_first')

        // Auto-retry after 3 seconds
        if (explanationRetryTimer) clearTimeout(explanationRetryTimer)
        explanationRetryTimer = setTimeout(async () => {
          explanationRetryTimer = null
          try {
            const retryResponse: any = await $fetch<any, string & {}>('/api/scores/explanation', {
              query: { type: 'nutrition', period, metric, score }
            })
            if (request !== latestModalRequest) return

            if (retryResponse.cached && retryResponse.analysis) {
              nutritionExplanations.value[cacheKey] = retryResponse.analysis
              modalData.value.analysisData = retryResponse.analysis
              modalData.value.explanation = null
              loadingExplanation.value = false
            }
          } catch (retryError) {
            console.error('Retry failed:', retryError)
          }
        }, 3000)
      } else {
        // Not cached and not generating (manual trigger required)
        modalData.value.explanation = t.value('no_insights')
      }
    } catch (error) {
      if (request !== latestModalRequest) return
      console.error('Error fetching nutrition explanation:', error)
      modalData.value.explanation = t.value('explanation_failed')
    } finally {
      if (!isGenerating && request === latestModalRequest) {
        loadingExplanation.value = false
      }
    }
  }

  let explanationRetryTimer: ReturnType<typeof setTimeout> | null = null

  onBeforeUnmount(() => {
    if (explanationRetryTimer) {
      clearTimeout(explanationRetryTimer)
      explanationRetryTimer = null
    }
  })

  function shortDate(date: string | Date) {
    return formatLocalizedDate(new Date(`${String(date).slice(0, 10)}T12:00:00`), {
      month: 'short',
      day: 'numeric'
    })
  }

  // Chart data computed properties
  const calorieTrackingData = computed(() => {
    const last30Days = allNutrition.value
      .filter((n) => n.calories)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
      .slice(-30)

    return {
      labels: last30Days.map((n) => shortDate(n.date)),
      datasets: [
        {
          label: t.value('calories_consumed'),
          data: last30Days.map((n) => n.calories),
          borderColor: chartColors.blue,
          backgroundColor: chartAlpha('blue', 0.1),
          fill: true,
          ...lineStyle
        },
        {
          label: t.value('calorie_goal'),
          data: last30Days.map((n) => n.caloriesGoal || 0),
          borderColor: chartColors.orange,
          backgroundColor: chartAlpha('orange', 0.1),
          borderDash: [5, 5],
          fill: false,
          ...lineStyle
        }
      ]
    }
  })

  const macroDistributionData = computed(() => {
    const known = (field: 'protein' | 'carbs' | 'fat') =>
      allNutrition.value.map((n) => knownIntake(n, field)).filter((value) => value !== null)
    const macros = [known('protein'), known('carbs'), known('fat')]
    if (macros.every((values) => values.length === 0)) {
      return {
        labels: [
          t.value('history_table_protein'),
          t.value('history_table_carbs'),
          t.value('history_table_fat')
        ],
        datasets: [
          {
            data: [0, 0, 0],
            backgroundColor: []
          }
        ]
      }
    }

    return {
      labels: [
        t.value('history_table_protein'),
        t.value('history_table_carbs'),
        t.value('history_table_fat')
      ],
      datasets: [
        {
          data: macros.map((values) =>
            Math.round(values.reduce((sum, value) => sum + value, 0) / (values.length || 1))
          ),
          backgroundColor: [chartColors.blue, chartColors.amber, chartColors.green],
          borderWidth: 0
        }
      ]
    }
  })

  const hydrationData = computed(() => {
    const withWater = allNutrition.value
      .filter((n) => n.waterMl)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
      .slice(-30)

    return {
      labels: withWater.map((n) => shortDate(n.date)),
      datasets: [
        {
          label: t.value('water_liters'),
          data: withWater.map((n) => parseFloat((n.waterMl / 1000).toFixed(1))),
          backgroundColor: chartColors.cyan,
          borderRadius: 3
        }
      ]
    }
  })

  // Chart options: one style for the three charts
  const lineStyle = {
    borderWidth: 2,
    pointRadius: 0,
    pointHoverRadius: 5,
    cubicInterpolationMode: 'monotone' as const
  }

  const hasCalorieData = computed(() => calorieTrackingData.value.labels.length > 0)
  const hasMacroData = computed(() => macroDistributionData.value.datasets[0]!.data.some(Boolean))
  const hasHydrationData = computed(() => hydrationData.value.labels.length > 0)

  const sharedPlugins = computed(() => ({
    legend: { position: 'bottom' as const },
    tooltip: { ...theme.colors.value.chartTooltip }
  }))

  const axisOptions = computed(() => ({
    x: {
      grid: { display: false },
      border: { display: false },
      ticks: { maxTicksLimit: 6, maxRotation: 0, autoSkip: true }
    },
    y: {
      border: { display: false },
      ticks: { maxTicksLimit: 5 }
    }
  }))

  const lineChartOptions = computed(() => ({
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index' as const, intersect: false },
    plugins: sharedPlugins.value,
    scales: axisOptions.value
  }))

  const doughnutChartOptions = computed(() => ({
    responsive: true,
    maintainAspectRatio: false,
    cutout: '68%',
    plugins: {
      ...sharedPlugins.value,
      tooltip: {
        ...theme.colors.value.chartTooltip,
        callbacks: {
          label: function (context: any) {
            const label = context.label || ''
            const value = context.parsed || 0
            return `${label}: ${value} g`
          }
        }
      }
    }
  }))

  const barChartOptions = computed(() => ({
    ...lineChartOptions.value,
    scales: { ...axisOptions.value, y: { ...axisOptions.value.y, beginAtZero: true } }
  }))

  // Watch filters and reset to page 1
  watch([filterAnalysis, filterCalories], () => {
    currentPage.value = 1
  })

  // Fetch all recommendations from stored explanations
  const allRecommendations = usePageState<any[]>('nutrition-history:allRecommendations', () => [])

  function metricLabel(metric: string) {
    const keys: Record<string, string> = {
      overall: 'metric_overall',
      macroBalance: 'score_macro_balance',
      quality: 'title_quality',
      adherence: 'title_adherence',
      hydration: 'score_hydration'
    }
    return t.value(keys[metric]!)
  }

  let latestRecommendationsRequest = 0

  async function fetchAllRecommendations() {
    const request = ++latestRecommendationsRequest
    const period = selectedPeriod.value
    const metrics = hasExplanationPeriod(period)
      ? ['overall', 'macroBalance', 'quality', 'adherence', 'hydration']
      : []

    const results = await Promise.all(
      metrics.map(async (metric) => {
        try {
          const response: any = await $fetch<any, string & {}>('/api/scores/explanation', {
            query: {
              type: 'nutrition',
              period,
              metric
            }
          })
          if (response.cached && response.analysis?.recommendations) {
            return response.analysis.recommendations.map((rec: any) => ({
              ...rec,
              metric
            }))
          }
        } catch (error) {
          console.error(`Error fetching recommendations for ${metric}:`, error)
        }
        return []
      })
    )

    // Another period was chosen while this one was loading
    if (request !== latestRecommendationsRequest) return

    const recommendations = results.flat()

    // Sort by priority (high first, then medium, then low)
    const priorityOrder = { high: 0, medium: 1, low: 2 }
    recommendations.sort((a, b) => {
      return (
        (priorityOrder[a.priority as keyof typeof priorityOrder] ?? 99) -
        (priorityOrder[b.priority as keyof typeof priorityOrder] ?? 99)
      )
    })

    if (request === latestRecommendationsRequest) allRecommendations.value = recommendations
  }

  watch(selectedPeriod, async () => {
    trackTabFilterChange('nutrition_history', 'period_days', selectedPeriod.value)
    await fetchAllRecommendations()
  })

  onMounted(() => trackNutritionView('history'))
  await usePageLoad('nutrition-history', async () => {
    // The advice below the table does not hold up the page
    const isLoaded = await Promise.all([
      fetchNutrition(),
      !import.meta.server && fetchAllRecommendations()
    ])
    return isLoaded[0]
  })
  if (import.meta.client && !allRecommendations.value.length) onMounted(fetchAllRecommendations)
</script>
