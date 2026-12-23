<template>
  <UDashboardPanel id="nutrition-strategy">
    <template #header>
      <UDashboardNavbar :title="t('history_page_title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <LayoutPageNavbarActions :overflow-items="nutritionOverflowItems">
            <ClientOnly>
              <DashboardTriggerMonitorButton />
            </ClientOnly>

            <UButton
              to="/nutrition/history"
              icon="i-lucide-history"
              color="neutral"
              variant="outline"
              size="sm"
              class="font-bold"
              :aria-label="t('nav_history')"
            >
              <span class="hidden md:inline">{{ t('nav_history') }}</span>
            </UButton>

            <UButton
              icon="i-lucide-refresh-cw"
              color="neutral"
              variant="outline"
              size="sm"
              class="font-bold"
              :loading="loading"
              :aria-label="t('nav_refresh')"
              @click="
                () => {
                  void refreshData()
                }
              "
            >
              <span class="hidden md:inline">{{ t('nav_refresh') }}</span>
            </UButton>

            <UButton
              to="/chat"
              icon="i-heroicons-chat-bubble-left-right"
              color="primary"
              variant="solid"
              size="sm"
              class="font-bold"
            >
              <span class="hidden md:inline">{{ t('nav_new_chat') }}</span>
              <span class="md:hidden">{{ t('nav_chat') }}</span>
            </UButton>

            <template #mobile>
              <LayoutNavbarIconButton
                icon="i-lucide-refresh-cw"
                :label="t('nav_refresh')"
                :loading="loading"
                @click="
                  () => {
                    void refreshData()
                  }
                "
              />
              <LayoutNavbarIconButton
                to="/chat"
                icon="i-heroicons-chat-bubble-left-right"
                :label="t('nav_new_chat')"
                color="primary"
                variant="solid"
              />
            </template>
          </LayoutPageNavbarActions>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="p-0 sm:p-6 space-y-4 sm:space-y-6 quick-capture-inset">
        <!-- Dashboard Branding -->
        <div class="px-4 sm:px-0">
          <h1 class="text-4xl font-black text-gray-900 dark:text-white uppercase tracking-tight">
            {{ t('branding_title') }}
          </h1>
          <p
            class="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-[0.2em] mt-1 italic"
          >
            {{ t('branding_subtitle') }}
          </p>
        </div>

        <UTabs v-model="activeNutritionTab" :items="tabs" class="w-full">
          <template #strategy>
            <UAlert
              v-if="loadErrors.length > 0"
              class="mt-4"
              color="warning"
              variant="soft"
              icon="i-heroicons-exclamation-triangle"
              :title="t('load_partial_title')"
            >
              <template #description>
                <ul class="list-disc list-inside space-y-1">
                  <li v-for="(message, index) in loadErrors" :key="index">{{ message }}</li>
                </ul>
              </template>
              <template #actions>
                <UButton
                  color="warning"
                  variant="soft"
                  size="xs"
                  icon="i-heroicons-arrow-path"
                  @click="
                    () => {
                      void refreshData()
                    }
                  "
                >
                  {{ t('nav_refresh') }}
                </UButton>
              </template>
            </UAlert>

            <div class="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-6 pt-4">
              <!-- Main Chart Section -->
              <div id="top-section" class="lg:col-span-2 space-y-4 sm:space-y-6">
                <UCard
                  :ui="{
                    root: 'rounded-none sm:rounded-lg shadow-none sm:shadow',
                    body: 'p-4 sm:p-6'
                  }"
                >
                  <template #header>
                    <div
                      class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 sm:gap-0"
                    >
                      <div>
                        <h3 class="text-base font-semibold leading-6 text-gray-900 dark:text-white">
                          {{ t('horizon_header') }}
                        </h3>
                        <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
                          {{ t('horizon_desc') }}
                        </p>
                      </div>
                      <div class="flex flex-wrap items-center gap-3">
                        <div class="flex items-center gap-1">
                          <div class="size-2 rounded-full bg-blue-500" />
                          <span class="text-[10px] text-gray-500">{{
                            t('horizon_legend_glycogen')
                          }}</span>
                        </div>
                        <div class="flex items-center gap-1">
                          <div class="size-2 rounded-full bg-blue-500 border border-dashed" />
                          <span class="text-[10px] text-gray-500">{{
                            t('horizon_legend_projected')
                          }}</span>
                        </div>
                        <div class="flex items-center gap-1">
                          <div class="size-2 rounded bg-error-500" />
                          <span class="text-[10px] text-gray-500">{{
                            t('horizon_legend_workout')
                          }}</span>
                        </div>
                        <div class="flex items-center gap-1">
                          <div class="size-2 rounded-full bg-primary-500" />
                          <span class="text-[10px] text-gray-500">{{
                            t('horizon_legend_meal')
                          }}</span>
                        </div>
                        <div class="flex items-center gap-1">
                          <div
                            class="size-0 border-l-[4px] border-l-transparent border-r-[4px] border-r-transparent border-b-[6px] border-b-primary-400"
                          />
                          <span class="text-[10px] text-gray-500">{{
                            t('horizon_legend_multiple')
                          }}</span>
                        </div>
                        <UBadge
                          v-if="intakeConfidenceNote"
                          color="neutral"
                          variant="subtle"
                          size="xs"
                          class="font-bold"
                          data-testid="intake-confidence"
                          :title="intakeConfidenceNote"
                        >
                          {{
                            intakeConfidence?.level === 'inferred' ? 'Assumed' : 'Partly assumed'
                          }}
                        </UBadge>
                        <UButton
                          :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
                          icon="i-heroicons-cog-6-tooth"
                          color="neutral"
                          variant="ghost"
                          size="xs"
                          @click="
                            () => {
                              void openChartSettings('horizon')
                            }
                          "
                        />
                      </div>
                    </div>
                  </template>

                  <div v-if="loadingWave" class="h-[300px] flex items-center justify-center">
                    <UIcon name="i-lucide-loader-2" class="size-8 animate-spin text-gray-400" />
                  </div>
                  <ClientOnly>
                    <NutritionMultiDayEnergyChart
                      v-if="!loadingWave && wavePoints.length"
                      :key="`horizon-${JSON.stringify(chartSettings.horizon)}`"
                      :points="wavePoints"
                      :journey-events="journeyEvents"
                      :workouts="waveWorkouts"
                      :highlighted-date="highlightedDate"
                      :settings="chartSettings.horizon"
                    />
                    <div
                      v-else-if="!loadingWave"
                      class="h-[300px] flex items-center justify-center text-gray-500"
                    >
                      {{ t('horizon_empty') }}
                    </div>
                  </ClientOnly>

                  <UAlert
                    v-if="missingPlannedStartActivities.length > 0"
                    class="mt-4"
                    color="warning"
                    variant="soft"
                    icon="i-heroicons-exclamation-triangle"
                    :title="t('horizon_alert_missing_start_title')"
                  >
                    <template #description>
                      <span v-if="missingPlannedStartActivities.length === 1">
                        {{ t('horizon_alert_missing_start_single') }}
                        <NuxtLink
                          :to="`/workouts/planned/${missingPlannedStartActivities[0].id}`"
                          class="font-bold underline hover:text-warning-600 transition-colors"
                        >
                          {{ missingPlannedStartActivities[0].title }}
                        </NuxtLink>
                      </span>
                      <span v-else>
                        {{
                          t('horizon_alert_missing_start_multiple', {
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
                      {{ t('horizon_alert_missing_start_footer') }}
                    </template>
                  </UAlert>
                </UCard>

                <UCard :ui="{ root: 'rounded-none sm:rounded-lg shadow-none sm:shadow' }">
                  <template #header>
                    <h3 class="text-base font-semibold leading-6 text-gray-900 dark:text-white">
                      {{ t('periodization_header') }}
                    </h3>
                  </template>
                  <div v-if="loadingStrategy" class="h-24 flex items-center justify-center">
                    <UIcon name="i-lucide-loader-2" class="size-6 animate-spin text-gray-400" />
                  </div>
                  <ClientOnly>
                    <NutritionWeeklyFuelingGrid
                      v-if="!loadingStrategy && strategy"
                      :days="strategy.fuelingMatrix"
                      @hover-day="highlightedDate = $event"
                    />
                  </ClientOnly>
                </UCard>
              </div>

              <!-- Sidebar Section -->
              <div class="space-y-4 sm:space-y-6 lg:row-span-2 lg:col-start-3">
                <!-- Active Fueling Feed (The "On-Ramp") -->
                <ClientOnly>
                  <NutritionActiveFuelingFeed
                    :feed="activeFeed"
                    :loading="loadingActiveFeed"
                    @open-ai-helper="openAiHelper"
                  />
                </ClientOnly>

                <!-- Strategy Summary Card -->
                <UCard
                  color="primary"
                  variant="subtle"
                  :ui="{ root: 'rounded-none sm:rounded-lg shadow-none sm:shadow' }"
                >
                  <template #header>
                    <div class="flex items-center gap-2">
                      <UIcon name="i-lucide-sparkles" class="size-5 text-primary-500" />
                      <h3 class="text-base font-semibold leading-6">{{ t('summary_header') }}</h3>
                    </div>
                  </template>
                  <div v-if="loadingStrategy" class="space-y-2">
                    <USkeleton class="h-4 w-full" />
                    <USkeleton class="h-4 w-3/4" />
                    <USkeleton class="h-4 w-5/6" />
                  </div>
                  <p
                    v-else-if="strategy"
                    class="text-sm leading-relaxed text-gray-700 dark:text-gray-300"
                  >
                    {{ strategy.summary }}
                  </p>
                </UCard>

                <UCard :ui="{ root: 'rounded-none sm:rounded-lg shadow-none sm:shadow' }">
                  <template #header>
                    <div class="flex items-center justify-between gap-3">
                      <div class="flex items-center gap-2">
                        <UIcon name="i-lucide-heart-handshake" class="size-5 text-rose-500" />
                        <h3 class="text-base font-semibold leading-6 text-gray-900 dark:text-white">
                          Recovery Context
                        </h3>
                      </div>
                      <UButton
                        color="neutral"
                        variant="ghost"
                        size="xs"
                        icon="i-lucide-plus"
                        @click="
                          () => {
                            void openCreateRecoveryEvent()
                          }
                        "
                      >
                        Log event
                      </UButton>
                    </div>
                  </template>

                  <div v-if="nutritionRecoveryItems.length" class="space-y-3">
                    <button
                      v-for="item in nutritionRecoveryItems"
                      :key="item.id"
                      type="button"
                      class="w-full rounded-xl border border-gray-200 px-4 py-3 text-left transition hover:border-primary-300 dark:border-gray-800"
                      @click="
                        () => {
                          void openRecoveryItem(item)
                        }
                      "
                    >
                      <div class="flex items-start justify-between gap-3">
                        <div>
                          <p class="text-sm font-semibold text-gray-900 dark:text-white">
                            {{ item.label }}
                          </p>
                          <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                            {{ item.description || item.origin }}
                          </p>
                        </div>
                        <span class="text-[10px] uppercase tracking-widest text-gray-400">
                          {{ item.startAt.slice(11, 16) }}
                        </span>
                      </div>
                    </button>
                  </div>
                  <div
                    v-else
                    class="rounded-xl border border-dashed border-gray-200 px-4 py-5 text-sm text-gray-500 dark:border-gray-800 dark:text-gray-400"
                  >
                    No manually logged recovery events in this metabolic horizon yet.
                  </div>
                </UCard>

                <!-- Hydration Debt Card -->
                <UCard :ui="{ root: 'rounded-none sm:rounded-lg shadow-none sm:shadow' }">
                  <template #header>
                    <div class="flex items-center gap-2">
                      <UIcon name="i-lucide-droplets" class="size-5 text-blue-500" />
                      <h3 class="text-base font-semibold leading-6 text-gray-900 dark:text-white">
                        {{ t('hydration_header') }}
                      </h3>
                    </div>
                  </template>
                  <div class="text-center py-4">
                    <div
                      class="mx-auto size-28 rounded-full border-8 flex items-center justify-center"
                      :class="hydrationRingClass"
                    >
                      <div class="flex flex-col items-center">
                        <span class="text-xl font-black text-gray-900 dark:text-white">
                          {{ ((strategy?.hydrationDebt || 0) / 1000).toFixed(1) }}L
                        </span>
                        <span class="text-[10px] uppercase font-bold tracking-wider text-gray-500">
                          {{ hydrationStatusLabel }}
                        </span>
                      </div>
                    </div>
                    <p class="text-sm text-gray-500 mt-3">{{ t('hydration_status_debt') }}</p>

                    <div
                      class="mt-4 p-3 bg-info-50 dark:bg-info-900/20 rounded-lg text-xs text-info-700 dark:text-info-300"
                    >
                      {{ hydrationAdvice }}
                    </div>

                    <UAlert
                      v-if="strategy?.showHydrationFlushPrompt"
                      color="warning"
                      variant="soft"
                      class="mt-4 text-left"
                      :title="strategy?.hydrationFlushPrompt"
                    >
                      <template #actions>
                        <UButton
                          size="xs"
                          color="warning"
                          variant="solid"
                          @click="
                            () => {
                              void resetHydrationDebt()
                            }
                          "
                        >
                          {{ t('hydration_reset_button') }}
                        </UButton>
                      </template>
                    </UAlert>
                  </div>

                  <template #footer>
                    <UButton
                      block
                      color="neutral"
                      variant="outline"
                      icon="i-lucide-clipboard-list"
                      @click="
                        () => {
                          showGroceryList = true
                        }
                      "
                    >
                      {{ t('grocery_button') }}
                    </UButton>
                  </template>
                </UCard>
              </div>

              <!-- Upcoming Fueling Plan -->
              <div class="lg:col-span-2">
                <ClientOnly>
                  <div v-if="upcomingPlan?.windows?.length" class="space-y-4">
                    <NutritionUpcomingFuelingFeed
                      :windows="upcomingPlan.windows"
                      @suggest="openAiHelperForWindow"
                      @export-grocery="showGroceryList = true"
                    />
                  </div>
                </ClientOnly>
              </div>
            </div>
          </template>

          <template #plan>
            <div class="pt-4 space-y-6">
              <div class="flex items-center justify-between">
                <div>
                  <h3 class="text-lg font-black uppercase tracking-tight">
                    {{ t('active_plan_header') }}
                  </h3>
                  <p class="text-xs text-gray-500 font-bold uppercase tracking-widest">
                    {{
                      isCurrentWeek ? t('active_plan_desc_current') : t('active_plan_desc_history')
                    }}
                  </p>
                </div>
              </div>
              <ClientOnly>
                <NutritionWeeklyPlanDashboard
                  ref="planDashboard"
                  :start-date="weekStartDate"
                  :end-date="weekEndDate"
                  :generating="generatingPlan"
                  @generate-draft="generatePlan"
                  @open-grocery="showGroceryList = true"
                  @suggest-window="openAiHelperForWindow"
                  @prev-week="prevWeek"
                  @next-week="nextWeek"
                />
              </ClientOnly>
            </div>
          </template>
        </UTabs>

        <UModal
          v-model:open="showGroceryList"
          :title="t('grocery_modal_title')"
          :description="t('grocery_modal_desc')"
          :ui="{ content: 'sm:max-w-2xl' }"
        >
          <template #content>
            <div class="p-6 space-y-4">
              <div class="flex flex-wrap items-center gap-2">
                <UButton
                  v-for="option in groceryRangeOptions"
                  :key="option.value"
                  size="xs"
                  :color="groceryRange === option.value ? 'primary' : 'neutral'"
                  :variant="groceryRange === option.value ? 'solid' : 'soft'"
                  @click="
                    () => {
                      groceryRange = option.value
                    }
                  "
                >
                  {{ option.label }}
                </UButton>
              </div>

              <div
                class="p-4 bg-primary-50 dark:bg-primary-900/20 rounded-xl border border-primary-100 dark:border-primary-800"
              >
                <div class="flex flex-wrap items-baseline gap-3">
                  <span class="text-3xl font-black text-primary-700 dark:text-primary-300">
                    {{ groceryData.totals.ingredients }}
                  </span>
                  <span class="text-sm text-primary-600/70">ingredients</span>
                  <span class="text-xs text-primary-600/60">
                    from {{ groceryData.totals.meals }} planned meals
                  </span>
                </div>
                <p class="text-[10px] text-primary-600/60 mt-1 italic">
                  Built from selected planned meals in the chosen range.
                </p>
              </div>

              <div v-if="groceryLoading" class="py-10 flex items-center justify-center">
                <UIcon name="i-lucide-loader-2" class="size-6 animate-spin text-gray-400" />
              </div>

              <div v-else-if="!groceryData.items.length" class="py-8 text-center text-gray-500">
                <p>No planned meal ingredients found for this range yet.</p>
                <p class="mt-1 text-xs">
                  {{
                    groceryRange === 'week'
                      ? `The Week range covers the plan week you are viewing (${weekStartDate} – ${weekEndDate}).`
                      : 'The 24h/48h/7d ranges look forward from today — switch to Week to cover the plan week you are viewing.'
                  }}
                </p>
              </div>

              <ul v-else class="space-y-2">
                <li
                  v-for="item in groceryData.items"
                  :key="`${item.ingredient}-${item.unit}`"
                  class="rounded-lg border border-gray-200 dark:border-gray-800 px-3 py-2"
                >
                  <div class="flex items-center gap-3">
                    <span class="font-semibold">{{ item.ingredient }}</span>
                    <span class="text-sm text-primary-600 dark:text-primary-400 ml-auto">
                      {{ formatGroceryQuantity(item.quantity)
                      }}{{ item.unit ? ` ${item.unit}` : '' }}
                    </span>
                  </div>
                  <p class="mt-1 text-[10px] text-gray-500">
                    {{ formatGrocerySources(item.sourceMeals) }}
                  </p>
                </li>
              </ul>

              <div
                class="p-3 bg-primary-50 dark:bg-primary-900/20 rounded-lg text-xs text-primary-700 dark:text-primary-300"
              >
                <strong>{{ t('grocery_tip_title') }}</strong> Grocery rows only include ingredients
                from planned meals, not loose targets or recommendation candidates.
              </div>
            </div>
          </template>
        </UModal>

        <!-- AI Meal Helper Modal -->
        <NutritionFoodAiModal
          v-model:open="showAiHelper"
          :date="format(new Date(), 'yyyy-MM-dd')"
          :initial-context="aiHelperContext"
          @updated="refreshData"
        />

        <!-- Meal Recommendation Modal -->
        <NutritionMealRecommendationModal
          v-model:open="showRecommendations"
          :date="recommendationContext.date"
          :target-carbs="recommendationContext.targetCarbs"
          :target-protein="recommendationContext.targetProtein"
          :target-kcal="recommendationContext.targetKcal"
          :window-type="recommendationContext.windowType"
          :window-key="recommendationContext.windowKey"
          :slot-name="recommendationContext.slotName"
          :window-assignments="recommendationContext.windowAssignments"
          :day-target-carbs="recommendationContext.dayTargetCarbs"
          :day-planned-carbs="recommendationContext.dayPlannedCarbs"
          :current-assigned-carbs="recommendationContext.currentAssignedCarbs"
          @updated="refreshData"
        />
      </div>
    </template>
  </UDashboardPanel>

  <NutritionHorizonSettingsModal v-model:open="isHorizonSettingsModalOpen" />
  <RecoveryContextSlideover
    :open="isRecoveryContextOpen"
    :item="selectedRecoveryItem"
    :create-mode="isRecoveryCreateMode"
    @update:open="isRecoveryContextOpen = $event"
    @saved="refreshData"
    @deleted="refreshData"
  />
</template>

<script setup lang="ts">
  import { format, parseISO, addDays, startOfWeek, subDays, isSameWeek } from 'date-fns'
  import { useTranslate } from '@tolgee/vue'
  import RecoveryContextSlideover from '~/components/recovery/RecoveryContextSlideover.vue'
  import { getCalendarActivities } from '~/utils/calendar'
  import { getPlannedWorkoutsWithMissingStartTime } from '~/utils/nutrition-timeline'
  import ChartSettingsModal from '~/components/charts/ChartSettingsModal.vue'
  import NutritionHorizonSettingsModal from '~/components/nutrition/NutritionHorizonSettingsModal.vue'
  import type { RecoveryContextItem } from '~/types/recovery-context'

  const { t } = useTranslate('nutrition')
  const toast = useToast()
  const { trackNutritionView, trackTabFilterChange } = useAnalytics()
  const activeNutritionTab = ref('0')

  definePageMeta({
    middleware: ['auth', 'nutrition-enabled'],
    layout: 'default'
  })

  useHead({
    title: 'Metabolic Strategy',
    meta: [
      {
        name: 'description',
        content: 'View your 7-day metabolic horizon, fueling periodization, and fluid balance.'
      }
    ]
  })

  const tabs = computed(() => [
    {
      label: t.value('tabs_strategy'),
      icon: 'i-lucide-activity',
      slot: 'strategy'
    },
    {
      label: t.value('tabs_plan'),
      icon: 'i-lucide-calendar-days',
      slot: 'plan'
    }
  ])

  const loadingWave = ref(true)
  const loadingStrategy = ref(true)
  const loadingActiveFeed = ref(true)
  const loadErrors = ref<string[]>([])
  const userStore = useUserStore()
  const generatingPlan = ref(false)
  const planDashboard = ref<any>(null)
  const wavePoints = ref<any[]>([])
  const intakeConfidence = ref<{
    measuredDays: number
    totalDays: number
    ratio: number
    level: string
  } | null>(null)

  /**
   * The horizon is mostly inference for most athletes, so it says so. Presenting an assumed curve
   * as a measured one is the difference between a useful projection and a misleading claim.
   */
  const intakeConfidenceNote = computed(() => {
    const c = intakeConfidence.value
    if (!c || c.totalDays === 0 || c.level === 'measured') return null

    const logged = `${c.measuredDays} of ${c.totalDays} days`
    if (c.level === 'inferred') {
      return `Assumes you followed your plan — food logged on ${logged}.`
    }
    return `Partly assumed — food logged on ${logged}.`
  })
  const journeyEvents = ref<any[]>([])
  const waveWorkouts = ref<any[]>([])
  const strategy = ref<any>(null)
  const activeFeed = ref<any>(null)
  const upcomingPlan = ref<any>(null)
  const showGroceryList = ref(false)
  const groceryLoading = ref(false)
  const groceryRange = ref<'week' | '24h' | '48h' | '7d'>('week')
  const groceryData = ref<{ items: any[]; totals: { ingredients: number; meals: number } }>({
    items: [],
    totals: { ingredients: 0, meals: 0 }
  })
  const highlightedDate = ref<string | null>(null)
  const missingPlannedStartActivities = ref<any[]>([])
  const selectedRecoveryItem = ref<RecoveryContextItem | null>(null)
  const isRecoveryContextOpen = ref(false)
  const isRecoveryCreateMode = ref(false)

  const isHorizonSettingsModalOpen = ref(false)

  const defaultChartSettings: any = {
    horizon: {
      smooth: true,
      yScale: 'fixed',
      showMarkers: true,
      showNowLine: true,
      showProjected: true,
      showWorkoutBars: true,
      opacity: 0.1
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

  function openChartSettings(key: string) {
    if (key === 'horizon') {
      isHorizonSettingsModalOpen.value = true
    }
  }

  const showAiHelper = ref(false)
  const aiHelperContext = ref<any>(null)

  const showRecommendations = ref(false)
  const recommendationContext = ref({
    date: format(new Date(), 'yyyy-MM-dd'),
    targetCarbs: 0,
    targetProtein: 0,
    targetKcal: 0,
    windowType: '',
    windowKey: '',
    slotName: '',
    windowAssignments: [] as any[],
    dayTargetCarbs: 0,
    dayPlannedCarbs: 0,
    currentAssignedCarbs: 0
  })
  const baseDate = ref(new Date())
  const weekStartDate = computed(() =>
    format(startOfWeek(baseDate.value, { weekStartsOn: 1 }), 'yyyy-MM-dd')
  )
  const weekEndDate = computed(() =>
    format(addDays(parseISO(weekStartDate.value), 6), 'yyyy-MM-dd')
  )

  const isCurrentWeek = computed(() => isSameWeek(baseDate.value, new Date(), { weekStartsOn: 1 }))

  function prevWeek() {
    baseDate.value = subDays(baseDate.value, 7)
  }

  function nextWeek() {
    baseDate.value = addDays(baseDate.value, 7)
  }

  const loading = computed(
    () => loadingWave.value || loadingStrategy.value || loadingActiveFeed.value
  )

  const { toggle: toggleTriggerMonitor } = useTriggerMonitor()

  const nutritionOverflowItems = computed(() => [
    [
      {
        label: t.value('nav_history'),
        icon: 'i-lucide-history',
        to: '/nutrition/history'
      },
      {
        label: 'Tasks',
        icon: 'i-heroicons-cpu-chip',
        onSelect: () => toggleTriggerMonitor()
      }
    ]
  ])

  const nutritionRecoveryItems = computed<RecoveryContextItem[]>(() =>
    journeyEvents.value.map((event: any) => ({
      id: `recovery:journey:${event.id}`,
      sourceRecordId: event.id,
      kind: 'journey_event',
      sourceType: 'manual_event',
      label: `${String(event.category || 'Event').replace(/_/g, ' ')} ${event.severity}/10`,
      description: event.description || 'Logged manually',
      severity: event.severity || null,
      startAt: new Date(event.timestamp).toISOString(),
      endAt: new Date(event.timestamp).toISOString(),
      isRange: false,
      editable: true,
      deletable: true,
      color: 'rgba(249, 115, 22, 0.18)',
      icon: 'i-lucide-heart-pulse',
      overlayStyle: 'marker',
      origin: 'Logged manually',
      category: event.category || null,
      metadata: {
        eventType: event.eventType,
        metabolicSnapshot: event.metabolicSnapshot
      }
    }))
  )

  function openRecoveryItem(item: RecoveryContextItem) {
    selectedRecoveryItem.value = item
    isRecoveryCreateMode.value = false
    isRecoveryContextOpen.value = true
  }

  function openCreateRecoveryEvent() {
    selectedRecoveryItem.value = null
    isRecoveryCreateMode.value = true
    isRecoveryContextOpen.value = true
  }

  function getWaveDateRange() {
    const dateKeys = wavePoints.value
      .map((p: any) => p?.dateKey)
      .filter((key: any) => typeof key === 'string')
      .sort()

    if (dateKeys.length > 0) {
      return {
        startDate: dateKeys[0],
        endDate: dateKeys[dateKeys.length - 1]
      }
    }

    return {
      startDate: format(addDays(new Date(), -1), 'yyyy-MM-dd'),
      endDate: format(addDays(new Date(), 3), 'yyyy-MM-dd')
    }
  }

  async function refreshMissingStartTimeWarning() {
    try {
      const { startDate, endDate } = getWaveDateRange()
      const calendarData = await ($fetch as any)('/api/calendar', {
        query: { startDate, endDate }
      })
      missingPlannedStartActivities.value = getPlannedWorkoutsWithMissingStartTime(
        getCalendarActivities(calendarData)
      )
    } catch (error) {
      console.error('Failed to evaluate planned workouts without start time:', error)
      missingPlannedStartActivities.value = []
    }
  }

  async function refreshData() {
    loadingWave.value = true
    loadingStrategy.value = true
    loadingActiveFeed.value = true
    loadErrors.value = []

    try {
      const [waveRes, strategyRes, feedRes, upcomingRes] = await Promise.allSettled([
        $fetch<any, string & {}>('/api/nutrition/extended-wave', { query: { daysAhead: 3 } }),
        $fetch<any, string & {}>('/api/nutrition/strategy'),
        $fetch<any, string & {}>('/api/nutrition/active-feed'),
        $fetch<any, string & {}>('/api/nutrition/upcoming-plan')
      ])

      if (waveRes.status === 'fulfilled') {
        wavePoints.value = (waveRes.value as any).points || []
        intakeConfidence.value = (waveRes.value as any).intakeConfidence || null
        journeyEvents.value = (waveRes.value as any).journeyEvents || []
        waveWorkouts.value = (waveRes.value as any).workouts || []
        await refreshMissingStartTimeWarning()
      } else {
        console.error('Failed to load extended wave:', waveRes.reason)
        wavePoints.value = []
        journeyEvents.value = []
        waveWorkouts.value = []
        missingPlannedStartActivities.value = []
        loadErrors.value.push(t.value('load_error_wave'))
      }

      if (strategyRes.status === 'fulfilled') {
        strategy.value = strategyRes.value
      } else {
        console.error('Failed to load strategy:', strategyRes.reason)
        strategy.value = null
        loadErrors.value.push(t.value('load_error_strategy'))
      }

      if (feedRes.status === 'fulfilled') {
        activeFeed.value = feedRes.value
      } else {
        console.error('Failed to load active feed:', feedRes.reason)
        activeFeed.value = null
        loadErrors.value.push(t.value('load_error_feed'))
      }

      if (upcomingRes.status === 'fulfilled') {
        upcomingPlan.value = upcomingRes.value
      } else {
        console.error('Failed to load upcoming plan:', upcomingRes.reason)
        upcomingPlan.value = null
        loadErrors.value.push(t.value('load_error_upcoming'))
      }
    } catch (e) {
      console.error('Failed to load nutrition strategy:', e)
    } finally {
      loadingWave.value = false
      loadingStrategy.value = false
      loadingActiveFeed.value = false
    }
  }

  async function generatePlan() {
    generatingPlan.value = true
    try {
      await $fetch<any, string & {}>('/api/nutrition/plan/generate', {
        method: 'POST',
        body: { startDate: weekStartDate.value, endDate: weekEndDate.value }
      })

      if (planDashboard.value) {
        planDashboard.value.refresh()
      }

      toast.add({
        title: t.value('plan_generate_success_title'),
        description: t.value('plan_generate_success_description'),
        color: 'success'
      })
    } catch (e: any) {
      console.error('Failed to generate plan:', e)
      toast.add({
        title: t.value('plan_generate_failed_title'),
        description: e?.data?.message || t.value('plan_generate_failed_description'),
        color: 'error'
      })
    } finally {
      generatingPlan.value = false
    }
  }

  onMounted(() => {
    trackNutritionView('index')
    refreshData()
  })

  watch(activeNutritionTab, (tab) => {
    trackTabFilterChange('nutrition', 'tab', tab === '0' ? 'strategy' : 'plan')
  })

  function openAiHelper(context: any) {
    // If we have targetCarbs and windowType, it's a recommendation request
    if ((context.carbs || context.targetCarbs) && (context.basedOnWindowType || context.type)) {
      recommendationContext.value = {
        date: context.date || format(new Date(), 'yyyy-MM-dd'),
        targetCarbs: context.carbs || context.targetCarbs,
        targetProtein: context.protein || context.targetProtein || 0,
        targetKcal: context.kcal || context.targetKcal || 0,
        windowType: context.basedOnWindowType || context.type,
        windowKey:
          context.windowKey ||
          context.basedOnWindowKey ||
          context.basedOnWindowType ||
          context.type,
        slotName: context.slotName || context.label || '',
        windowAssignments: Array.isArray(context.windowAssignments)
          ? context.windowAssignments
          : [],
        dayTargetCarbs: context.dayTargetCarbs || 0,
        dayPlannedCarbs: context.dayPlannedCarbs || 0,
        currentAssignedCarbs: context.currentAssignedCarbs || 0
      }
      showRecommendations.value = true
      return
    }

    // Otherwise, it's for general AI help/logging
    aiHelperContext.value = {
      type: 'suggestion',
      targetCarbs: context.carbs,
      windowType: context.basedOnWindowType,
      item: context.item
    }
    showAiHelper.value = true
  }

  function openAiHelperForWindow(window: any) {
    // This is the new recommendation flow
    const dateFromWindow =
      window.dateKey ||
      (typeof window.startTime === 'string' && window.startTime.length >= 10
        ? window.startTime.slice(0, 10)
        : format(new Date(), 'yyyy-MM-dd'))

    recommendationContext.value = {
      date: dateFromWindow,
      targetCarbs: window.targetCarbs,
      targetProtein: window.targetProtein || 0,
      targetKcal: window.targetKcal || 0,
      windowType: window.type,
      windowKey: window.windowKey || window.type,
      slotName: window.slotName || window.label || '',
      windowAssignments: Array.isArray(window.windowAssignments) ? window.windowAssignments : [],
      dayTargetCarbs: window.dayTargetCarbs || 0,
      dayPlannedCarbs: window.dayPlannedCarbs || 0,
      currentAssignedCarbs: window.currentAssignedCarbs || 0
    }
    showRecommendations.value = true
  }

  const hydrationAdvice = computed(() => {
    if (!strategy.value) return t.value('hydration_advice_unavailable')
    const debt = strategy.value.hydrationDebt
    if (debt > 2000) return t.value('hydration_advice_severe')
    if (debt > 1500) return t.value('hydration_advice_high')
    if (debt > 500) return t.value('hydration_advice_moderate')
    return t.value('hydration_advice_optimal')
  })

  const hydrationStatus = computed(() => strategy.value?.hydrationStatus || 'green')
  const hydrationStatusLabel = computed(() =>
    t.value(
      hydrationStatus.value === 'red'
        ? 'hydration_level_high'
        : hydrationStatus.value === 'yellow'
          ? 'hydration_level_moderate'
          : 'hydration_level_balanced'
    )
  )
  const hydrationRingClass = computed(() => {
    if (hydrationStatus.value === 'red') {
      return 'border-error-500 bg-error-50 dark:bg-error-900/20'
    }
    if (hydrationStatus.value === 'yellow') {
      return 'border-yellow-500 bg-yellow-50 dark:bg-yellow-900/20'
    }
    return 'border-success-500 bg-success-50 dark:bg-success-900/20'
  })

  async function resetHydrationDebt() {
    try {
      await $fetch<any, string & {}>('/api/nutrition/hydration-reset', { method: 'POST' })
      await refreshData()
      toast.add({
        title: t.value('hydration_reset_success_title'),
        description: t.value('hydration_reset_success_description'),
        color: 'success'
      })
    } catch (error: any) {
      console.error('Failed to reset hydration debt:', error)
      toast.add({
        title: t.value('hydration_reset_failed_title'),
        description: error?.data?.message || t.value('hydration_reset_failed_description'),
        color: 'error'
      })
    }
  }

  const groceryRangeOptions = [
    { value: 'week', label: 'Week' },
    { value: '24h', label: '24h' },
    { value: '48h', label: '48h' },
    { value: '7d', label: '7d' }
  ] as const

  function getGroceryRangeDates() {
    // 'week' covers the plan week currently shown in the dashboard; the hour-based
    // options roll forward from today. The API treats `end` as inclusive end-of-day.
    if (groceryRange.value === 'week') {
      return { start: weekStartDate.value, end: weekEndDate.value }
    }
    const start = format(new Date(), 'yyyy-MM-dd')
    if (groceryRange.value === '24h') {
      return { start, end: start }
    }
    if (groceryRange.value === '7d') {
      return { start, end: format(addDays(new Date(), 6), 'yyyy-MM-dd') }
    }
    return { start, end: format(addDays(new Date(), 1), 'yyyy-MM-dd') }
  }

  async function loadGroceryList() {
    groceryLoading.value = true
    try {
      const range = getGroceryRangeDates()
      const response = await $fetch<any, string & {}>('/api/nutrition/grocery', {
        query: range
      })
      groceryData.value = {
        items: (response as any).items || [],
        totals: (response as any).totals || { ingredients: 0, meals: 0 }
      }
    } catch (error: any) {
      console.error('Failed to load grocery list:', error)
      groceryData.value = {
        items: [],
        totals: { ingredients: 0, meals: 0 }
      }
      toast.add({
        title: t.value('grocery_load_failed_title'),
        description: error?.data?.message || t.value('grocery_load_failed_description'),
        color: 'error'
      })
    } finally {
      groceryLoading.value = false
    }
  }

  function formatGroceryQuantity(value: number) {
    if (!Number.isFinite(value)) return '0'
    return Math.round(value * 10) / 10
  }

  function formatGrocerySources(sourceMeals: Array<{ date: string; title: string }> = []) {
    return sourceMeals.map((meal) => `${meal.date} • ${meal.title}`).join(' · ')
  }

  watch(showGroceryList, (open) => {
    if (open) {
      loadGroceryList()
    }
  })

  watch(groceryRange, () => {
    if (showGroceryList.value) {
      loadGroceryList()
    }
  })
</script>
