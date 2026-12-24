<template>
  <UDashboardPanel id="nutrition-detail">
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <UButton
            icon="i-heroicons-arrow-left"
            color="neutral"
            variant="ghost"
            :aria-label="t('detail_back')"
            to="/nutrition/history"
          >
            <span class="hidden sm:inline">{{ t('detail_back') }}</span>
          </UButton>
        </template>
        <template #right>
          <div class="flex items-center gap-2">
            <UButton
              v-if="nutrition"
              icon="i-heroicons-sparkles"
              color="primary"
              variant="soft"
              size="sm"
              class="font-bold"
              :loading="generatingPlan"
              @click="
                () => {
                  void handleGeneratePlan()
                }
              "
            >
              {{ t('detail_regenerate_plan') }}
            </UButton>
            <UButton
              v-if="nutrition"
              icon="i-heroicons-chat-bubble-left-right"
              color="primary"
              variant="solid"
              size="sm"
              class="font-bold"
              @click="
                () => {
                  void chatAboutNutrition()
                }
              "
            >
              <span class="hidden sm:inline">{{ t('detail_chat_about') }}</span>
              <span class="sm:hidden">{{ t('detail_chat_short') }}</span>
            </UButton>
            <ClientOnly>
              <DashboardTriggerMonitorButton />
            </ClientOnly>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="max-w-4xl mx-auto w-full p-0 sm:p-6 pb-24">
        <div v-if="loading" class="flex items-center justify-center py-24">
          <UIcon name="i-heroicons-arrow-path" class="w-8 h-8 animate-spin text-primary-500" />
        </div>

        <div v-else-if="error" class="p-6 text-center">
          <UAlert
            icon="i-heroicons-exclamation-triangle"
            color="error"
            variant="soft"
            :title="t('detail_data_error')"
            :description="error"
          />
        </div>

        <div v-else-if="nutrition" class="space-y-4 sm:space-y-8">
          <UAlert
            v-if="partialLoadWarning"
            color="warning"
            variant="soft"
            icon="i-heroicons-exclamation-triangle"
            :description="t('detail_partial_warning')"
          />

          <!-- 0. THE DATE HEADER -->
          <UCard
            :ui="{
              root: 'rounded-none sm:rounded-xl shadow-none sm:shadow border-x-0 sm:border-x'
            }"
            class="shadow-sm overflow-hidden"
            :class="[
              fuelState === 3
                ? 'border-red-200 dark:border-red-900/50'
                : fuelState === 2
                  ? 'border-orange-200 dark:border-orange-900/50'
                  : 'border-blue-200 dark:border-blue-900/50'
            ]"
          >
            <div class="flex items-center gap-2 sm:justify-between relative z-10">
              <UButton
                :aria-label="$t({ key: 'a11y_previous', ns: 'common' })"
                icon="i-heroicons-chevron-left"
                color="neutral"
                variant="ghost"
                class="shrink-0"
                @click="
                  () => {
                    void navigateDate(-1)
                  }
                "
              />

              <div
                class="min-w-0 flex-1 px-2 sm:px-4 grid grid-cols-1 md:grid-cols-3 gap-4 items-center"
              >
                <!-- Title Section -->
                <div class="md:col-span-2">
                  <div
                    class="text-[10px] font-black uppercase tracking-[0.2em] text-gray-500 italic mb-1"
                  >
                    {{
                      formatDateUTC(
                        nutrition?.date || (route.params.id as string),
                        'EEEE, MMMM do yyyy',
                        { locale: dateLocale() }
                      )
                    }}
                  </div>
                  <h1
                    class="text-xl sm:text-2xl font-black tracking-tight text-gray-900 dark:text-white uppercase truncate"
                  >
                    {{ t('detail_fueling_strategy') }}
                  </h1>
                  <p
                    class="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-[0.2em] mt-1 italic"
                  >
                    {{ t('detail_metabolic_status') }}
                  </p>
                </div>

                <!-- Desktop Fuel State (Consolidated) -->
                <div
                  class="hidden md:flex md:col-span-1 items-center justify-between pl-6 border-l border-gray-100 dark:border-gray-800"
                >
                  <div class="space-y-1">
                    <div class="flex items-center gap-2">
                      <h2
                        class="text-base font-black uppercase tracking-tight"
                        :class="[
                          fuelState === 3
                            ? 'text-red-600 dark:text-red-400'
                            : fuelState === 2
                              ? 'text-orange-600 dark:text-orange-400'
                              : 'text-blue-600 dark:text-blue-400'
                        ]"
                      >
                        {{ stateLabel }}
                      </h2>
                      <UTooltip v-if="nutrition.isManualLock" :text="t('detail_manual_lock')">
                        <UIcon name="i-heroicons-lock-closed" class="w-4 h-4 text-gray-400" />
                      </UTooltip>
                    </div>
                    <p class="text-[10px] text-gray-500 font-bold uppercase tracking-widest italic">
                      {{ t('detail_fuel_state', { state: fuelState }) }}
                    </p>
                  </div>

                  <!-- Goal Profile Offset -->
                  <div v-if="goalAdjustment !== 0" class="text-right">
                    <UBadge
                      variant="soft"
                      :color="goalAdjustment < 0 ? 'error' : 'success'"
                      size="sm"
                      class="font-black"
                    >
                      {{ goalAdjustment > 0 ? '+' : '' }}{{ goalAdjustment }}%
                    </UBadge>
                  </div>
                </div>
              </div>

              <UButton
                :aria-label="$t({ key: 'a11y_next', ns: 'common' })"
                icon="i-heroicons-chevron-right"
                color="neutral"
                variant="ghost"
                class="shrink-0"
                @click="
                  () => {
                    void navigateDate(1)
                  }
                "
              />
            </div>
          </UCard>

          <!-- 1. THE METABOLIC STATUS (Header) -->
          <NutritionFuelStateHeader
            :fuel-state="fuelState"
            :is-locked="nutrition.isManualLock"
            :goal-adjustment="goalAdjustment"
            :settings="nutritionSettings"
            :weight="userStore.currentWeightKg || 75"
            :targets="{
              calories: nutrition.caloriesGoal || 2500,
              carbs: nutrition.carbsGoal || 300,
              protein: nutrition.proteinGoal || 150,
              fat: nutrition.fatGoal || 80
            }"
            :fueling-plan="nutrition.fuelingPlan"
            :actuals="{
              calories: nutrition.calories || 0,
              carbs: nutrition.carbs || 0,
              protein: nutrition.protein || 0,
              fat: nutrition.fat || 0
            }"
            :hide-banner="true"
            class="px-4 sm:px-0 md:!-mt-4"
          />

          <!-- Mobile-only Banner (Duplicate for mobile logic simplicity) -->
          <div
            class="md:hidden rounded-none sm:rounded-xl p-4 shadow-none sm:shadow border-y sm:border border-gray-100 dark:border-gray-800 transition-all duration-500"
            :class="[
              fuelState === 3
                ? 'bg-red-50 dark:bg-red-950/20 border-red-100 dark:border-red-900/50'
                : fuelState === 2
                  ? 'bg-orange-50 dark:bg-orange-950/20 border-orange-100 dark:border-orange-900/50'
                  : 'bg-blue-50 dark:bg-blue-950/20 border-blue-100 dark:border-blue-900/50'
            ]"
          >
            <div class="flex items-start justify-between">
              <div class="space-y-1">
                <div class="flex items-center gap-2">
                  <h2
                    class="text-lg font-black uppercase tracking-tight"
                    :class="[
                      fuelState === 3
                        ? 'text-red-600 dark:text-red-400'
                        : fuelState === 2
                          ? 'text-orange-600 dark:text-orange-400'
                          : 'text-blue-600 dark:text-blue-400'
                    ]"
                  >
                    {{ t('fuel_state_banner', { state: fuelState, label: stateLabel }) }}
                  </h2>
                </div>
                <p class="text-xs text-gray-600 dark:text-gray-400 font-medium">
                  {{ stateDescription }}
                </p>
              </div>
              <div v-if="goalAdjustment !== 0" class="text-right">
                <UBadge
                  variant="soft"
                  :color="goalAdjustment < 0 ? 'error' : 'success'"
                  class="font-black text-[10px]"
                >
                  {{ goalAdjustment > 0 ? '+' : '' }}{{ goalAdjustment }}%
                </UBadge>
              </div>
            </div>
          </div>

          <!-- 1.5 LIVE ENERGY CHART -->
          <div
            class="bg-white dark:bg-gray-900/50 rounded-none sm:rounded-xl border-y sm:border border-gray-100 dark:border-gray-800 p-4 sm:p-6 shadow-none sm:shadow"
          >
            <div class="flex items-center justify-between mb-4">
              <div class="flex items-center gap-1.5">
                <h4
                  class="text-[10px] font-black uppercase text-gray-400 tracking-widest flex items-center gap-1.5"
                >
                  <UIcon name="i-heroicons-bolt" class="w-3.5 h-3.5 text-primary-500" />
                  {{ t('live_energy') }}
                </h4>
              </div>
              <div class="flex items-center gap-2">
                <UTabs
                  v-model="energyViewIdx"
                  :items="[
                    { label: '%', value: '0' },
                    { label: 'kcal', value: '1' },
                    { label: t('tab_carbs'), value: '2' }
                  ]"
                  size="xs"
                  class="w-32"
                />
                <UButton
                  :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
                  icon="i-heroicons-cog-6-tooth"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  @click="
                    () => {
                      isDetailSettingsModalOpen = true
                    }
                  "
                />
              </div>
            </div>
            <ClientOnly>
              <NutritionLiveEnergyChart
                :key="`detail-${JSON.stringify(chartSettings.detail)}`"
                :points="energyPoints"
                :ghost-points="ghostPoints"
                :journey-events="journeyEvents"
                :view-mode="energyViewMode"
                :settings="chartSettings.detail"
              />
            </ClientOnly>

            <div class="px-1">
              <UAlert
                v-if="missingPlannedStartActivities.length > 0"
                class="mt-4"
                color="warning"
                variant="soft"
                icon="i-heroicons-exclamation-triangle"
                :title="t('detail_missing_start_title')"
              >
                <template #description>
                  <span v-if="missingPlannedStartActivities.length === 1">
                    {{ t('detail_missing_start_single') }}
                    <NuxtLink
                      :to="`/workouts/planned/${missingPlannedStartActivities[0].id}`"
                      class="font-bold underline hover:text-warning-600 transition-colors"
                    >
                      {{ missingPlannedStartActivities[0].title }}
                    </NuxtLink>
                  </span>
                  <span v-else>
                    {{
                      t('detail_missing_start_multiple', {
                        count: missingPlannedStartActivities.length
                      })
                    }}
                    <template
                      v-for="(activity, index) in missingPlannedStartActivities"
                      :key="activity.id"
                    >
                      <NuxtLink
                        :to="`/workouts/planned/${activity.id}`"
                        class="font-bold underline hover:text-warning-600 transition-colors"
                      >
                        {{ activity.title }}
                      </NuxtLink>
                      <span v-if="index < missingPlannedStartActivities.length - 1">, </span>
                    </template>
                  </span>
                  {{ t('detail_missing_start_footer') }}
                </template>
              </UAlert>
            </div>

            <!-- Legend/Status -->
            <div
              class="flex items-center justify-between text-[9px] font-bold uppercase tracking-widest text-gray-400 px-1 mt-4"
            >
              <div class="flex gap-3">
                <span class="flex items-center gap-1"
                  ><span class="w-1.5 h-1.5 rounded-full bg-primary-500"></span>
                  {{ t('legend_actual') }}</span
                >
                <span class="flex items-center gap-1"
                  ><span
                    class="w-1.5 h-1.5 rounded-full border border-primary-500 border-dashed"
                  ></span>
                  {{ t('legend_predicted') }}</span
                >
                <span v-if="ghostPoints.length > 0" class="flex items-center gap-1">
                  <span class="w-1.5 h-1.5 border border-purple-400 border-dashed"></span>
                  {{ t('legend_ghost') }}
                </span>
              </div>
              <div class="flex gap-3">
                <span class="flex items-center gap-1">
                  <UIcon name="i-tabler-tools-kitchen-2" class="w-3 h-3 text-green-500" />
                  {{ t('horizon_legend_meal') }}
                </span>
                <span class="flex items-center gap-1">
                  <UIcon name="i-tabler-bike" class="w-3 h-3 text-red-500" />
                  {{ t('horizon_legend_workout') }}
                </span>
              </div>
            </div>
          </div>

          <!-- 2. THE TIMELINE (The What & When) -->
          <div class="space-y-4 px-4 sm:px-0">
            <div class="flex items-center justify-between">
              <h2 class="text-base font-black uppercase tracking-widest text-gray-400">
                {{ t('fueling_timeline') }}
              </h2>
              <div class="flex items-center gap-4">
                <span class="text-[10px] font-bold text-gray-400 uppercase tracking-tighter">{{
                  t('active_windows', { count: timeline.length })
                }}</span>
                <div class="flex items-center gap-2">
                  <UButton
                    icon="i-heroicons-sparkles"
                    color="primary"
                    variant="ghost"
                    size="xs"
                    @click="
                      () => {
                        void openAiModal()
                      }
                    "
                  >
                    <span class="hidden sm:inline">{{ t('log_with_ai') }}</span>
                    <span class="sm:hidden">{{ t('log_short') }}</span>
                  </UButton>
                  <UButton
                    :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
                    icon="i-heroicons-cog-6-tooth"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    @click="
                      () => {
                        isTimelineSettingsModalOpen = true
                      }
                    "
                  />
                </div>
              </div>
            </div>
            <UAlert
              v-if="carbsTargetReached"
              color="warning"
              variant="soft"
              icon="i-heroicons-information-circle"
              :description="
                t('detail_carb_target_reached', {
                  actual: Math.round(nutrition.carbs || 0),
                  target: Math.round(nutrition.carbsGoal || 0)
                })
              "
            />
          </div>
          <div class="sm:px-0">
            <NutritionFuelingTimeline
              :windows="timeline"
              :is-locked="nutrition.isManualLock"
              :settings="chartSettings.timeline"
              :dietary-constraints="nutritionSettings"
              @add="handleAddItem"
              @add-ai="handleAddItemAi"
              @edit="handleEditItem"
            />
          </div>

          <!-- 3. AI INSIGHTS (Expanded Analysis) -->
          <div class="px-0 sm:px-0">
            <UCard
              v-if="nutrition.aiAnalysisJson"
              :ui="{
                root: 'rounded-none sm:rounded-xl shadow-none sm:shadow border-x-0 sm:border-x',
                body: 'p-4 sm:p-6'
              }"
              class="mt-4 sm:mt-8 overflow-hidden border-primary-100 dark:border-primary-900 shadow-lg"
            >
              <template #header>
                <div class="flex items-center justify-between">
                  <h2 class="text-lg font-black uppercase tracking-tighter flex items-center gap-2">
                    <UIcon name="i-heroicons-sparkles" class="w-5 h-5 text-primary-500" />
                    {{ t('detail_coach_analysis') }}
                  </h2>
                  <UButton
                    variant="ghost"
                    color="neutral"
                    icon="i-heroicons-arrow-path"
                    size="xs"
                    :loading="isAnalyzingNutrition"
                    @click="
                      () => {
                        void analyzeNutrition()
                      }
                    "
                    >{{ t('detail_analyze_refresh') }}</UButton
                  >
                </div>
              </template>

              <div class="space-y-6">
                <div class="bg-gray-50 dark:bg-gray-900/50 p-4 rounded-xl">
                  <p class="text-sm leading-relaxed text-gray-700 dark:text-gray-300">
                    {{ nutrition.aiAnalysisJson.executive_summary }}
                  </p>
                </div>

                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div
                    v-for="section in nutrition.aiAnalysisJson.sections"
                    :key="section.title"
                    class="space-y-2"
                  >
                    <h4 class="text-[10px] font-black uppercase text-gray-400 tracking-widest">
                      {{ section.title }}
                    </h4>
                    <ul class="space-y-1">
                      <li
                        v-for="point in section.analysis_points"
                        :key="point"
                        class="text-xs flex items-start gap-2"
                      >
                        <UIcon
                          name="i-heroicons-chevron-right"
                          class="w-3 h-3 mt-0.5 text-primary-500"
                        />
                        {{ point }}
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </UCard>

            <UCard
              v-else
              :ui="{
                root: 'rounded-none sm:rounded-xl shadow-none sm:shadow border-x-0 sm:border-x',
                body: 'p-4 sm:p-6'
              }"
              class="mt-4 sm:mt-8 overflow-hidden"
            >
              <template #header>
                <div class="flex items-center justify-between">
                  <h2 class="text-lg font-black uppercase tracking-tighter flex items-center gap-2">
                    <UIcon name="i-heroicons-sparkles" class="w-5 h-5 text-primary-500" />
                    {{ t('detail_coach_analysis') }}
                  </h2>
                </div>
              </template>
              <div class="flex flex-col items-center justify-center py-8 text-center space-y-4">
                <p
                  v-if="nutrition.aiAnalysisStatus === 'FAILED' && !isAnalyzingNutrition"
                  class="text-sm font-bold text-error-500 max-w-md"
                >
                  {{ t('detail_analyze_failed_title') }}
                </p>
                <p class="text-sm text-gray-500 dark:text-gray-400 max-w-md">
                  {{ t('detail_analyze_empty_desc') }}
                </p>
                <UButton
                  color="primary"
                  icon="i-heroicons-sparkles"
                  :loading="isAnalyzingNutrition"
                  @click="
                    () => {
                      void analyzeNutrition()
                    }
                  "
                >
                  {{ t('detail_analyze_cta') }}
                </UButton>
              </div>
            </UCard>
          </div>

          <!-- 4. MANUAL NOTES -->
          <div class="px-4 sm:px-0">
            <NotesEditor
              v-model="nutrition.notes"
              :notes-updated-at="nutrition.notesUpdatedAt"
              :api-endpoint="`/api/nutrition/${nutritionApiId}/notes`"
              @update:notes-updated-at="nutrition.notesUpdatedAt = $event"
            />
          </div>
        </div>

        <NutritionFoodItemModal
          v-model:open="showItemModal"
          :nutrition-id="nutrition?.id"
          :date="nutrition?.date || (route.params.id as string)"
          :mode="modalMode"
          :initial-data="modalInitialData"
          @updated="fetchData"
        />
        <NutritionFoodAiModal
          v-model:open="showAiModal"
          :nutrition-id="nutrition?.id"
          :date="nutrition?.date || (route.params.id as string)"
          :initial-context="aiModalContext"
          @updated="fetchData"
        />

        <NutritionDetailSettingsModal v-model:open="isDetailSettingsModalOpen" />
        <NutritionFuelingTimelineSettingsModal v-model:open="isTimelineSettingsModalOpen" />
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { isAnalysisProcessing } from '#shared/analysis-status'
  import { getCalendarActivities } from '~/utils/calendar'
  import {
    mapNutritionToTimeline,
    getPlannedWorkoutsWithMissingStartTime
  } from '~/utils/nutrition-timeline'
  import { ABSORPTION_PROFILES, type AbsorptionType } from '~/utils/nutrition-absorption'
  import { addDays, format } from 'date-fns'
  import NutritionDetailSettingsModal from '~/components/nutrition/NutritionDetailSettingsModal.vue'
  import NutritionFuelingTimelineSettingsModal from '~/components/nutrition/FuelingTimelineSettingsModal.vue'

  definePageMeta({
    middleware: ['auth', 'nutrition-enabled']
  })

  const route = useRoute()
  const toast = useToast()
  const userStore = useUserStore()
  const { formatDateUTC } = useFormat()
  const { t } = useTranslate('nutrition')
  const { formatLocalizedDate } = useLocalizedDate()
  const { dateLocale } = useDateFnsLocale()
  const { trackNutritionView, trackNutritionAnalyze, trackTabFilterChange } = useAnalytics()
  const energyViewIdx = ref('0')

  // State
  const nutrition = ref<any>(null)
  const workouts = ref<any[]>([])
  const journeyEvents = ref<any[]>([])
  const nutritionSettings = ref<any>(null)
  const loading = ref(true)
  const error = ref<string | null>(null)
  const partialLoadWarning = ref(false)
  const generatingPlan = ref(false)
  const analyzingNutrition = ref(false)
  const isAnalyzingNutrition = computed(
    () =>
      analyzingNutrition.value ||
      isAnalysisProcessing(nutrition.value?.aiAnalysisStatus, nutrition.value?.updatedAt)
  )

  const showItemModal = ref(false)
  const showAiModal = ref(false)
  const isDetailSettingsModalOpen = ref(false)
  const isTimelineSettingsModalOpen = ref(false)
  const modalMode = ref<'add' | 'edit'>('add')
  const modalInitialData = ref<any>(null)
  const aiModalContext = ref<any>(null)

  const nutritionApiId = computed(() => {
    if (!nutrition.value) return ''
    return nutrition.value.id || nutrition.value.date || (route.params.id as string)
  })

  const defaultChartSettings: any = {
    detail: {
      smooth: true,
      yScale: 'fixed',
      showMarkers: true,
      showNowLine: true,
      showProjected: true,
      opacity: 0.1
    },
    timeline: {
      sortLatestFirst: true,
      hideEmptyWindows: false,
      hideHydration: false,
      hidePastSuggestions: true,
      showSupplements: true,
      mergeWindows: true
    }
  }

  const chartSettings = computed(() => {
    const userSettings = userStore.user?.dashboardSettings?.nutritionCharts || {}
    const merged: any = {}
    for (const key in defaultChartSettings) {
      merged[key] = {
        ...defaultChartSettings[key],
        ...(userSettings[key] || {})
      }
    }
    return merged
  })

  useHead({
    title: computed(() => {
      // The URL may hold a record id, which only becomes a date once the day has loaded.
      const id = route.params.id as string
      const date = nutrition.value?.date || (/^\d{4}-\d{2}-\d{2}/.test(id) ? id : '')
      return date
        ? t.value('page_fueling_strategy_dated', { date: formatDateLabel(date) })
        : t.value('detail_fueling_strategy')
    }),
    meta: [
      {
        name: 'description',
        content: computed(() => t.value('detail_meta_description'))
      }
    ]
  })

  const energyViewMode = computed(() => {
    if (energyViewIdx.value === '0') return 'percent'
    if (energyViewIdx.value === '1') return 'kcal'
    return 'carbs'
  })

  // State Labels for Header
  const stateLabel = computed(() => {
    switch (fuelState.value) {
      case 3:
        return t.value('state_performance')
      case 2:
        return t.value('state_steady')
      default:
        return t.value('state_eco')
    }
  })

  const stateDescription = computed(() => {
    switch (fuelState.value) {
      case 3:
        return t.value('detail_desc_3')
      case 2:
        return t.value('detail_desc_2')
      default:
        return t.value('detail_desc_1')
    }
  })

  // Computed
  const fuelState = computed(() => {
    if (!nutrition.value?.fuelingPlan) return 1

    // The plan reports the day's fuel state directly. The description-parsing fallback below only
    // held while every session produced an intra-workout window, which is no longer the case.
    const fromPlan = Number(nutrition.value.fuelingPlan.dailyTotals?.fuelState)
    if (Number.isFinite(fromPlan) && fromPlan >= 1) return fromPlan

    const intra = nutrition.value.fuelingPlan.windows?.find((w: any) => w.type === 'INTRA_WORKOUT')
    if (intra?.description?.includes('State 3')) return 3
    if (intra?.description?.includes('State 2')) return 2
    return 1
  })

  const goalAdjustment = computed(() => {
    return nutritionSettings.value?.targetAdjustmentPercent || 0
  })

  const carbsTargetReached = computed(() => {
    const actual = Number(nutrition.value?.carbs || 0)
    const target = Number(nutrition.value?.carbsGoal || 0)
    return target > 0 && actual >= target
  })

  const energyPoints = computed(() => {
    // Priority: Server-provided points (consistent with metabolic chain)
    return nutrition.value?.energyPoints || []
  })

  const missingPlannedStartActivities = computed(() =>
    getPlannedWorkoutsWithMissingStartTime(workouts.value)
  )

  // Metabolic Ghost Line - Fetched from server
  const ghostPoints = ref<any[]>([])
  const loadingGhost = ref(false)

  let latestGhostId = 0

  async function fetchGhostPoints() {
    const ghostId = ++latestGhostId
    loadingGhost.value = false
    const recommendationStore = useRecommendationStore()
    const mealRec = recommendationStore.todayRecommendation?.analysisJson?.meal_recommendation
    if (!mealRec || !nutrition.value) {
      ghostPoints.value = []
      return
    }

    const recDate = recommendationStore.todayRecommendation?.date
    const viewingDate = nutrition.value?.date
    const viewingDateStr =
      viewingDate instanceof Date ? viewingDate.toISOString().split('T')[0] : viewingDate

    if (recDate && viewingDateStr && recDate.split('T')[0] !== viewingDateStr.split('T')[0]) {
      ghostPoints.value = []
      return
    }

    loadingGhost.value = true
    try {
      const { points } = await ($fetch as any)('/api/nutrition/simulate-impact', {
        method: 'POST',
        body: {
          date: viewingDateStr,
          carbs: mealRec.carbs,
          absorptionType: mealRec.absorptionType
        }
      })
      if (ghostId === latestGhostId) ghostPoints.value = points
    } catch (e) {
      console.error('Failed to fetch ghost points:', e)
      if (ghostId === latestGhostId) ghostPoints.value = []
    } finally {
      if (ghostId === latestGhostId) loadingGhost.value = false
    }
  }

  // Watch for recommendation or nutrition changes to refresh ghost line
  const recommendationStore = useRecommendationStore()
  watch(
    [() => recommendationStore.todayRecommendation, nutrition],
    () => {
      fetchGhostPoints()
    },
    { immediate: true }
  )

  const timeline = computed(() => {
    if (!nutrition.value || !nutritionSettings.value) return []

    try {
      const result = mapNutritionToTimeline(
        nutrition.value,

        workouts.value,

        {
          preWorkoutWindow: nutritionSettings.value.preWorkoutWindow || 90,

          postWorkoutWindow: nutritionSettings.value.postWorkoutWindow || 60,

          baseProteinPerKg: nutritionSettings.value.baseProteinPerKg || 1.6,

          baseFatPerKg: nutritionSettings.value.baseFatPerKg || 1.0,

          weight: userStore.currentWeightKg || 75,

          mealPattern: nutritionSettings.value.mealPattern,

          timezone: (useFormat() as any).timezone.value,

          mergeWindows: chartSettings.value.timeline?.mergeWindows ?? true
        }
      )

      return result
    } catch (error) {
      return []
    }
  })

  // Data Fetching

  // Only the latest request may update the page, so a slow response cannot show another day
  let latestFetchId = 0

  async function fetchData() {
    const fetchId = ++latestFetchId
    const isStale = () => fetchId !== latestFetchId

    loading.value = true
    error.value = null
    partialLoadWarning.value = false

    const id = route.params.id as string

    try {
      const nData = (await ($fetch as any)(`/api/nutrition/${id}`, {
        query: { currentTime: new Date().toISOString() }
      })) as any

      if (isStale()) return

      nutrition.value = nData
      journeyEvents.value = nData.journeyEvents || []
    } catch (fetchError: any) {
      if (isStale()) return
      console.error('Fetch Error:', fetchError)
      error.value = t.value('detail_load_error')
      loading.value = false
      return
    }

    const dateStr = nutrition.value.date

    try {
      const calendarData = await ($fetch as any)('/api/calendar', {
        query: { startDate: dateStr, endDate: dateStr }
      })

      if (isStale()) return

      workouts.value = getCalendarActivities(calendarData).filter(
        (a) =>
          (a.source === 'completed' || a.source === 'planned') &&
          a.type !== 'Rest' &&
          a.type !== 'Note'
      )
    } catch (calendarError) {
      if (isStale()) return
      console.error('Failed to load calendar activities:', calendarError)
      workouts.value = []
      partialLoadWarning.value = true
    }

    try {
      const sData = (await ($fetch as any)('/api/profile/nutrition')) as any
      if (isStale()) return

      nutritionSettings.value = sData.settings
    } catch (settingsError) {
      if (isStale()) return
      console.error('Failed to load nutrition settings:', settingsError)
      nutritionSettings.value = null
      partialLoadWarning.value = true
    } finally {
      if (!isStale()) loading.value = false
    }
  }

  // Event Handlers
  async function handleGeneratePlan() {
    if (!nutrition.value) return
    generatingPlan.value = true
    try {
      const response = await ($fetch as any)('/api/nutrition/generate-plan', {
        method: 'POST',
        body: { date: nutrition.value.date }
      })
      toast.add({
        title: t.value('detail_plan_updated_title'),
        description: response?.message || t.value('detail_plan_updated_desc'),
        color: 'primary'
      })
      await fetchData()
    } catch (error: any) {
      toast.add({
        title: t.value('detail_analyze_error_title'),
        description: error?.data?.message || t.value('detail_plan_error_desc'),
        color: 'error'
      })
    } finally {
      generatingPlan.value = false
    }
  }

  async function analyzeNutrition() {
    if (!nutrition.value) return
    analyzingNutrition.value = true
    trackNutritionAnalyze('single')
    try {
      await $fetch<any, string & {}>(`/api/nutrition/${nutritionApiId.value}/analyze`, {
        method: 'POST'
      })
      toast.add({
        title: t.value('detail_analyze_started_title'),
        description: t.value('detail_analyze_started_desc'),
        color: 'primary'
      })
    } catch (error) {
      analyzingNutrition.value = false
      toast.add({
        title: t.value('detail_analyze_error_title'),
        description: t.value('detail_analyze_error_desc'),
        color: 'error'
      })
    }
  }

  function chatAboutNutrition() {
    if (!nutrition.value) return
    navigateTo({
      path: '/chat',
      query: {
        initialMessage: `Please analyze my nutrition and fueling strategy for ${nutrition.value.date} (nutrition ID: ${nutritionApiId.value}).`
      }
    })
  }

  function handleAddItem(event: { type: string; meals?: string[] }) {
    // Map window type to meal type if possible
    let mealType = 'snacks'
    if (event.meals && event.meals.length > 0) {
      const firstMeal = event.meals[0]?.toLowerCase()
      if (['breakfast', 'lunch', 'dinner', 'snacks'].includes(firstMeal!)) {
        mealType = firstMeal!
      }
    } else if (event.type === 'PRE_WORKOUT') {
      mealType = 'breakfast'
    } else if (event.type === 'POST_WORKOUT') {
      mealType = 'lunch'
    }

    modalMode.value = 'add'
    modalInitialData.value = { mealType }
    showItemModal.value = true
  }

  function handleAddItemAi(event: { type: string; meals?: string[] }) {
    let mealType = 'snacks'
    if (event.meals && event.meals.length > 0) {
      const firstMeal = event.meals[0]?.toLowerCase()
      if (['breakfast', 'lunch', 'dinner', 'snacks'].includes(firstMeal!)) {
        mealType = firstMeal!
      }
    } else if (event.type === 'PRE_WORKOUT') {
      mealType = 'breakfast'
    } else if (event.type === 'POST_WORKOUT') {
      mealType = 'lunch'
    }

    aiModalContext.value = { mealType }
    showAiModal.value = true
  }

  function handleEditItem(item: any) {
    modalMode.value = 'edit'
    modalInitialData.value = item
    showItemModal.value = true
  }

  function openAiModal(mealType: string = 'snacks') {
    aiModalContext.value = { mealType }
    showAiModal.value = true
  }

  function formatDateLabel(date: string) {
    if (!date) return ''
    const d = new Date(date + 'T12:00:00') // Force noon to avoid TZ shift in label
    return formatLocalizedDate(d, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric'
    })
  }

  function formatDatePrimary(date: string) {
    if (!date) return ''
    const d = new Date(date + 'T12:00:00') // Force noon to avoid TZ shift in label
    return `${formatLocalizedDate(d, {
      month: 'long',
      day: 'numeric'
    })},`
  }

  function formatDateWeekday(date: string) {
    if (!date) return ''
    const d = new Date(date + 'T12:00:00') // Force noon to avoid TZ shift in label
    return formatLocalizedDate(d, {
      weekday: 'long'
    })
  }

  function navigateDate(days: number) {
    const currentId = route.params.id as string
    let baseDateStr = currentId

    if (!/^\d{4}-\d{2}-\d{2}$/.test(currentId) && nutrition.value?.date) {
      baseDateStr = nutrition.value.date
    }

    // If we still don't have a date string, fallback to today
    if (!/^\d{4}-\d{2}-\d{2}$/.test(baseDateStr)) {
      baseDateStr = format(new Date(), 'yyyy-MM-dd')
    }

    const baseDate = new Date(baseDateStr + 'T12:00:00')
    const targetDate = addDays(baseDate, days)
    const dateStr = format(targetDate, 'yyyy-MM-dd')

    navigateTo(`/nutrition/${dateStr}`)
  }

  watch(() => route.params.id, fetchData)

  const { onTaskCompleted, onTaskFailed } = useUserRunsState()

  onTaskCompleted('analyze-nutrition', async () => {
    await fetchData()
    analyzingNutrition.value = false
    toast.add({
      title: t.value('detail_analyze_complete_title'),
      description: t.value('detail_analyze_complete_desc'),
      color: 'success',
      icon: 'i-heroicons-check-circle'
    })
  })

  onTaskFailed('analyze-nutrition', async (run) => {
    analyzingNutrition.value = false
    await fetchData()
    toast.add({
      title: t.value('detail_analyze_failed_title'),
      description: run.error?.message || t.value('detail_analyze_error_desc'),
      color: 'error',
      icon: 'i-heroicons-exclamation-circle'
    })
  })

  onMounted(async () => {
    trackNutritionView('detail')
    await fetchData()
  })

  watch(energyViewIdx, (tab) => {
    const view = tab === '0' ? 'percent' : tab === '1' ? 'kcal' : 'carbs'
    trackTabFilterChange('nutrition_detail', 'energy_view', view)
  })
</script>
