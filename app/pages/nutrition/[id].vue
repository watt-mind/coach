<template>
  <UDashboardPanel id="nutrition-detail">
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <UiBackButton to="/nutrition/history" />
        </template>
        <template #right>
          <div class="flex items-center gap-2">
            <ClientOnly>
              <DashboardTriggerMonitorButton />
            </ClientOnly>
            <UButton
              v-if="nutrition && !nutrition.isManualLock"
              icon="i-ph-plus-bold"
              size="sm"
              @click="openItemModal({ type: 'DAILY_BASE' })"
            >
              {{ t('log_food') }}
            </UButton>
            <UDropdownMenu v-if="nutrition" :items="moreActions">
              <UButton
                icon="i-ph-dots-three-bold"
                color="neutral"
                variant="ghost"
                size="sm"
                :loading="generatingPlan"
                :aria-label="$t({ key: 'navbar_more_actions', ns: 'common' })"
              />
            </UDropdownMenu>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="max-w-4xl mx-auto w-full">
        <UiPageSkeleton v-if="loading && !nutrition" title />

        <div v-else-if="error" class="p-6 text-center">
          <UAlert
            icon="i-ph-warning-bold"
            color="error"
            variant="soft"
            :title="t('detail_data_error')"
            :description="error"
          />
        </div>

        <div v-else-if="nutrition" class="space-y-4">
          <UAlert
            v-if="isPartial"
            color="warning"
            variant="soft"
            icon="i-ph-warning-bold"
            :description="t('detail_partial_warning')"
          />

          <header class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
                {{ formatDateLabel(nutrition.date) }}
              </h1>
              <p v-if="nutrition.fuelingPlan" class="mt-1 text-sm text-muted">
                <span class="font-medium text-default">{{ stateLabel }}</span>
                <template v-if="goalAdjustment !== 0">
                  · {{ t('goal_offset') }} {{ goalAdjustment > 0 ? '+' : '' }}{{ goalAdjustment }}%
                </template>
              </p>
              <p v-if="nutrition.isManualLock" class="mt-1 text-sm text-muted">
                {{ t('detail_manual_lock') }}
              </p>
              <p v-if="nutrition.fuelingPlan" class="mt-1 text-sm text-muted">
                {{ stateDescription }}
              </p>
            </div>
            <div class="flex shrink-0">
              <UButton
                :aria-label="$t({ key: 'a11y_previous', ns: 'common' })"
                icon="i-ph-caret-left-bold"
                color="neutral"
                variant="ghost"
                class="max-sm:size-11 max-sm:justify-center"
                @click="navigateDate(-1)"
              />
              <UButton
                :aria-label="$t({ key: 'a11y_next', ns: 'common' })"
                icon="i-ph-caret-right-bold"
                color="neutral"
                variant="ghost"
                class="max-sm:size-11 max-sm:justify-center"
                @click="navigateDate(1)"
              />
            </div>
          </header>

          <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
            <div class="mb-2 flex items-baseline justify-between gap-3">
              <h2 class="text-base font-semibold text-highlighted">{{ t('day_summary') }}</h2>
              <span class="text-sm text-muted">{{ t('intake_legend') }}</span>
            </div>
            <NutritionDayIntake
              :nutrition="nutrition"
              :settings="nutritionSettings"
              :weight="userStore.currentWeightKg || 75"
              :fuel-state="fuelState"
            />
            <p v-if="carbsTargetReached" class="mt-3 text-sm text-muted">
              {{
                t('detail_carb_target_reached', {
                  actual: Math.round(nutrition.carbs || 0),
                  target: Math.round(nutrition.carbsGoal || 0)
                })
              }}
            </p>
          </section>

          <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
            <div class="mb-4 flex items-center justify-between gap-2">
              <h2 class="text-base font-semibold text-highlighted">{{ t('fueling_timeline') }}</h2>
              <div class="flex shrink-0">
                <UButton
                  icon="i-ph-sparkle-bold"
                  color="neutral"
                  variant="ghost"
                  size="sm"
                  @click="openAiModal({ type: 'DAILY_BASE' })"
                >
                  {{ t('log_with_ai') }}
                </UButton>
                <UButton
                  :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
                  icon="i-ph-gear-six-bold"
                  color="neutral"
                  variant="ghost"
                  size="sm"
                  @click="isTimelineSettingsModalOpen = true"
                />
              </div>
            </div>
            <NutritionFuelingTimeline
              v-if="timeline.length"
              :fuel-state="fuelState"
              :windows="timeline"
              :is-locked="nutrition.isManualLock"
              :settings="chartSettings.timeline"
              :dietary-constraints="nutritionSettings"
              @add="openItemModal"
              @add-ai="openAiModal"
              @edit="editItem"
            />
            <USkeleton v-else-if="loading" class="h-64 w-full" />
            <p v-else class="text-sm text-muted">{{ t('timeline_empty') }}</p>
          </section>

          <UiFold :title="t('fuel_levels_title')" :summary="fuelLevelSummary">
            <div class="flex items-center justify-between gap-2">
              <UTabs
                v-model="energyViewIdx"
                :items="[
                  { label: '%', value: '0' },
                  { label: 'kcal', value: '1' },
                  { label: t('tab_carbs'), value: '2' }
                ]"
                size="xs"
                :content="false"
                class="w-auto shrink-0"
              />
              <UButton
                :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
                icon="i-ph-gear-six-bold"
                color="neutral"
                variant="ghost"
                size="sm"
                @click="isDetailSettingsModalOpen = true"
              />
            </div>
            <ClientOnly>
              <NutritionLiveEnergyChart
                :key="`detail-${JSON.stringify(chartSettings.detail)}`"
                class="mt-3"
                :points="energyPoints"
                :ghost-points="ghostPoints"
                :journey-events="nutrition.journeyEvents || []"
                :view-mode="energyViewMode"
                :settings="chartSettings.detail"
              />
            </ClientOnly>
            <div class="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
              <span class="inline-flex items-center gap-1.5">
                <span class="w-4 border-t-2 border-data-blue" />{{ t('legend_actual') }}
              </span>
              <span class="inline-flex items-center gap-1.5">
                <span class="w-4 border-t-2 border-dashed border-data-blue" />
                {{ t('legend_predicted') }}
              </span>
              <span v-if="ghostPoints.length > 0" class="inline-flex items-center gap-1.5">
                <span class="w-4 border-t-2 border-dashed border-accented" />
                {{ t('legend_ghost') }}
              </span>
            </div>
            <NutritionMissingStartTimes :workouts="workoutsWithoutStart" class="mt-2" />
          </UiFold>

          <UiFold :title="t('detail_coach_analysis')" :summary="analysis?.executive_summary">
            <div v-if="analysis" class="space-y-4">
              <p class="max-w-prose text-base text-default">{{ analysis.executive_summary }}</p>
              <div v-for="section in analysis.sections" :key="section.title">
                <h3 class="text-sm font-semibold text-highlighted">{{ section.title }}</h3>
                <ul class="mt-1 max-w-prose list-disc space-y-1 pl-5 text-sm text-default">
                  <li v-for="point in section.analysis_points" :key="point">{{ point }}</li>
                </ul>
              </div>
            </div>
            <div v-else class="space-y-1 text-sm">
              <p
                v-if="nutrition.aiAnalysisStatus === 'FAILED' && !isAnalyzingNutrition"
                class="font-medium text-error"
              >
                {{ t('detail_analyze_failed_title') }}
              </p>
              <p class="text-muted">{{ t('detail_analyze_empty_desc') }}</p>
            </div>
            <UButton
              class="mt-4"
              color="neutral"
              variant="outline"
              size="sm"
              :icon="analysis ? 'i-ph-arrows-clockwise-bold' : 'i-ph-sparkle-bold'"
              :loading="isAnalyzingNutrition"
              @click="analyzeNutrition"
            >
              {{ t(analysis ? 'detail_analyze_refresh' : 'detail_analyze_cta') }}
            </UButton>
          </UiFold>

          <NotesEditor
            v-model="nutrition.notes"
            :title="t('day_notes_title')"
            :notes-updated-at="nutrition.notesUpdatedAt"
            :api-endpoint="`/api/nutrition/${nutritionApiId}/notes`"
            @update:notes-updated-at="nutrition.notesUpdatedAt = $event"
          />
        </div>

        <NutritionFoodItemModal
          v-model:open="showItemModal"
          :nutrition-id="nutrition?.id"
          :date="nutrition?.date || (route.params.id as string)"
          :mode="modalMode"
          :initial-data="modalInitialData"
          @updated="load"
        />
        <NutritionFoodAiModal
          v-model:open="showAiModal"
          :nutrition-id="nutrition?.id"
          :date="nutrition?.date || (route.params.id as string)"
          :initial-context="aiModalContext"
          @updated="load"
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
  import { generationOutcome, GENERATION_FAILURE_STATUSES } from '~/utils/generation-outcome'
  import type { TriggerRun } from '~/utils/user-runs-client'
  import { mealTypeForWindow } from '~/utils/nutrition-timeline'
  import { addDays, format } from 'date-fns'
  import NutritionDetailSettingsModal from '~/components/nutrition/NutritionDetailSettingsModal.vue'
  import NutritionFuelingTimelineSettingsModal from '~/components/nutrition/FuelingTimelineSettingsModal.vue'

  const { serverError } = useServerMessage()

  definePageMeta({
    middleware: ['auth', 'nutrition-enabled']
  })

  const route = useRoute()
  const toast = useToast()
  const userStore = useUserStore()
  const { formatDateUTC, getUserLocalDate } = useFormat()
  const { t } = useTranslate('nutrition')
  const { formatLocalizedDate } = useLocalizedDate()
  const { trackNutritionView, trackNutritionAnalyze, trackTabFilterChange } = useAnalytics()
  const energyViewIdx = ref('0')

  const {
    nutrition,
    settings: nutritionSettings,
    loading,
    error,
    isPartial,
    timeline,
    fuelState,
    workoutsWithoutStart,
    load
  } = useNutritionDay(() => route.params.id as string)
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
    timeline: {}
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

  const analysis = computed(() => nutrition.value?.aiAnalysisJson ?? null)

  // The live level only belongs to today; another day has a curve, not a "now".
  const fuelLevelSummary = computed(() => {
    const isToday = nutrition.value?.date === formatDateUTC(getUserLocalDate(), 'yyyy-MM-dd')
    return isToday && nutrition.value.percentage != null
      ? t.value('fuel_level_now', { percent: Math.round(nutrition.value.percentage) })
      : ''
  })

  const moreActions = computed(() => [
    [
      {
        label: t.value('detail_chat_about'),
        icon: 'i-ph-chat-circle-dots-bold',
        onSelect: chatAboutNutrition
      },
      {
        label: t.value('detail_regenerate_plan'),
        icon: 'i-ph-sparkle-bold',
        onSelect: () => {
          void handleGeneratePlan()
        }
      }
    ]
  ])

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

  async function handleGeneratePlan() {
    if (!nutrition.value) return
    generatingPlan.value = true
    try {
      const response = await ($fetch as any)('/api/nutrition/generate-plan', {
        method: 'POST',
        body: { date: nutrition.value.date }
      })
      toast.add(
        response?.skipped
          ? {
              title: t.value('detail_plan_locked_title'),
              description: t.value('detail_plan_locked_desc'),
              color: 'warning'
            }
          : {
              title: t.value('detail_plan_updated_title'),
              description: t.value('detail_plan_updated_desc'),
              color: 'primary'
            }
      )
      await load()
    } catch (error: any) {
      toast.add({
        title: t.value('detail_analyze_error_title'),
        description: serverError(error) || t.value('detail_plan_error_desc'),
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
      const result = await $fetch<any, string & {}>(
        `/api/nutrition/${nutritionApiId.value}/analyze`,
        { method: 'POST' }
      )
      if (result?.jobId) startedRunIds.add(result.jobId)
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

  function openItemModal(window: { type: string; meals?: string[]; startTime?: Date }) {
    modalMode.value = 'add'
    modalInitialData.value = {
      mealType: mealTypeForWindow(window),
      mealChosen: Boolean(window.meals?.length),
      slotStart: window.startTime
    }
    showItemModal.value = true
  }

  function editItem(item: any) {
    modalMode.value = 'edit'
    modalInitialData.value = item
    showItemModal.value = true
  }

  function openAiModal(window: { type: string; meals?: string[] }) {
    aiModalContext.value = {
      mealType: mealTypeForWindow(window),
      mealChosen: Boolean(window.meals?.length)
    }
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

  const { onTaskCompleted, onTaskFailed } = useUserRunsState({ checkOutput: true })

  const startedRunIds = new Set<string>()
  const isRunOfThisDay = (run: TriggerRun) =>
    startedRunIds.has(run.id) || Boolean(run.tags?.includes(`nutrition:${nutrition.value?.id}`))

  onTaskCompleted('analyze-nutrition', async (run) => {
    if (!isRunOfThisDay(run)) return
    await load()
    analyzingNutrition.value = false
    if (run.resultUnknown) return
    const outcome = generationOutcome(run.output)
    if (outcome === 'failed') {
      toast.add({
        title: t.value('detail_analyze_failed_title'),
        color: 'warning',
        icon: 'i-ph-warning-circle-bold'
      })
    }
    if (outcome !== 'success') return
    toast.add({
      title: t.value('detail_analyze_complete_title'),
      description: t.value('detail_analyze_complete_desc'),
      color: 'success',
      icon: 'i-ph-check-circle-bold'
    })
  })

  onTaskFailed(
    'analyze-nutrition',
    async (run) => {
      if (!isRunOfThisDay(run)) return
      analyzingNutrition.value = false
      await load()
      if (run.status === 'CANCELED') return
      toast.add({
        title: t.value('detail_analyze_failed_title'),
        description: run.error?.message || t.value('detail_analyze_error_desc'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    },
    { statuses: GENERATION_FAILURE_STATUSES }
  )

  onMounted(async () => {
    trackNutritionView('detail')
    await load()
  })

  watch(energyViewIdx, (tab) => {
    const view = tab === '0' ? 'percent' : tab === '1' ? 'kcal' : 'carbs'
    trackTabFilterChange('nutrition_detail', 'energy_view', view)
  })
</script>
