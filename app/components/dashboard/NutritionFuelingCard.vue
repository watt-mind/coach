<template>
  <UCard :ui="{ root: 'rounded-none sm:rounded-lg shadow-none sm:shadow', body: 'p-0 sm:p-4' }">
    <template #header>
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2">
          <template v-if="loading">
            <USkeleton class="w-3 h-3 rounded-full" />
            <USkeleton class="h-4 w-32" />
          </template>
          <template v-else>
            <div
              v-if="nutrition"
              class="w-3 h-3 rounded-full"
              :class="{
                'bg-blue-500': fuelState === 1,
                'bg-orange-500': fuelState === 2,
                'bg-red-500': fuelState === 3
              }"
            />
            <UIcon v-else name="i-heroicons-beaker" class="w-4 h-4 text-gray-400" />
            <div class="flex flex-col">
              <h3
                class="font-bold text-gray-900 dark:text-white text-[11px] sm:text-sm tracking-tight uppercase"
              >
                {{ t('nutrition_fueling_title') }}
              </h3>
              <span
                v-if="nutrition"
                class="text-[9px] sm:text-xs text-gray-500 font-medium uppercase tracking-tight"
              >
                {{ stateLabel }}
              </span>
              <span v-else class="text-[9px] sm:text-xs text-gray-500 font-medium italic">{{
                t('nutrition_fueling_no_plan_yet')
              }}</span>
            </div>
          </template>
        </div>
        <div class="flex items-center gap-2">
          <UButton
            v-if="!loading"
            :to="`/nutrition/${formatDateUTC(new Date(), 'yyyy-MM-dd')}`"
            variant="ghost"
            color="neutral"
            size="xs"
            icon="i-heroicons-arrow-right"
            trailing
            :title="t('nutrition_fueling_open_journal')"
            :aria-label="t('nutrition_fueling_open_journal')"
          />
          <UButton
            v-if="!loading"
            :loading="generating"
            variant="ghost"
            color="neutral"
            size="xs"
            icon="i-heroicons-sparkles"
            :title="t('nutrition_fueling_regenerate')"
            :aria-label="t('nutrition_fueling_regenerate')"
            @click="
              () => {
                void handleGenerate()
              }
            "
          />
          <UButton
            v-if="!loading"
            to="/profile/settings?tab=nutrition"
            variant="ghost"
            color="neutral"
            size="xs"
            icon="i-heroicons-cog-6-tooth"
            :title="t('nutrition_fueling_settings')"
          />
          <UBadge v-if="strategy" color="neutral" variant="subtle" size="xs">
            {{ strategy }}
          </UBadge>
        </div>
      </div>
    </template>

    <!-- Loading State -->
    <div v-if="loading" class="p-4">
      <div class="grid grid-cols-1 md:grid-cols-2 gap-8">
        <div class="space-y-4">
          <div class="space-y-2">
            <USkeleton class="h-3 w-1/2" />
            <USkeleton class="h-6 w-full rounded-full" />
          </div>
          <div class="grid grid-cols-3 gap-4">
            <USkeleton v-for="i in 3" :key="i" class="h-16 w-full rounded-xl" />
          </div>
        </div>
        <div class="space-y-3">
          <div v-for="i in 3" :key="i" class="flex gap-3">
            <USkeleton class="w-2.5 h-2.5 rounded-full mt-1" />
            <div class="flex-1 space-y-2">
              <USkeleton class="h-3 w-1/4" />
              <USkeleton class="h-2 w-3/4" />
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Empty State -->
    <div
      v-else-if="!nutrition"
      class="p-6 text-center flex flex-col items-center justify-center h-full min-h-[200px] space-y-3"
    >
      <UIcon name="i-heroicons-calendar-slash" class="w-10 h-10 text-gray-300 dark:text-gray-600" />
      <p class="text-xs text-gray-500 dark:text-gray-400">
        {{ t('nutrition_fueling_empty_unlock') }}
      </p>
      <div class="flex gap-2">
        <UButton
          :loading="generating"
          variant="soft"
          color="primary"
          size="xs"
          icon="i-heroicons-sparkles"
          @click="
            () => {
              void handleGenerate()
            }
          "
        >
          {{ t('nutrition_fueling_generate_button') }}
        </UButton>
        <UButton to="/plan" variant="soft" color="neutral" size="xs">{{
          t('nutrition_fueling_set_goal_button')
        }}</UButton>
      </div>
    </div>

    <!-- Active Plan Content -->
    <div v-else class="p-4 space-y-6">
      <div class="grid grid-cols-1 md:grid-cols-2 gap-8 items-stretch">
        <!-- Left Side: Tank & Info -->
        <div class="space-y-6">
          <!-- Fuel Tank Visualization -->

          <div
            class="space-y-2 group cursor-pointer"
            @click="
              () => {
                showExplainModal = true
              }
            "
          >
            <div class="flex justify-between text-xs font-bold uppercase tracking-wider">
              <span class="text-gray-500 flex items-center gap-1">
                {{ t('nutrition_fueling_glycogen_tank') }}
                <UTooltip
                  v-if="isChainCalibrating"
                  :text="chainCalibrationTooltip"
                  :content="{ side: 'top' }"
                >
                  <UBadge color="warning" variant="soft" size="xs">{{
                    t('nutrition_fueling_calibrating')
                  }}</UBadge>
                </UTooltip>
                <UIcon
                  name="i-heroicons-information-circle"
                  class="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity"
                />
              </span>
              <span :class="tankColorClass">{{ tankPercentage }}%</span>
            </div>
            <div
              class="h-6 w-full bg-gray-100 dark:bg-gray-800 rounded-full overflow-hidden border border-gray-200 dark:border-gray-700 ring-primary-500/0 group-hover:ring-2 transition-all duration-300"
            >
              <div
                class="h-full transition-all duration-1000 relative"
                :class="tankBarClass"
                :style="{ width: `${tankPercentage}%` }"
              >
                <!-- Subtle pattern/shine -->
                <div
                  class="absolute inset-0 opacity-20 bg-gradient-to-r from-white/0 via-white/50 to-white/0 animate-shimmer"
                />
              </div>
            </div>
            <p class="text-xs text-gray-500 italic flex justify-between items-center">
              {{ tankAdvice }}
              <span
                class="text-[9px] font-black uppercase text-primary-500 opacity-0 group-hover:opacity-100 transition-opacity"
                >{{ t('nutrition_fueling_show_breakdown') }}</span
              >
            </p>
            <p v-if="isChainCalibrating" class="text-[10px] text-amber-600 dark:text-amber-400">
              {{
                t('nutrition_fueling_calibration_note', { current: chainAnchoredDays, total: 7 })
              }}
            </p>
          </div>

          <!-- Live Energy Visualization -->
          <div class="pt-6 border-t border-gray-100 dark:border-gray-800">
            <div
              class="bg-white dark:bg-gray-900/50 rounded-xl border border-gray-100 dark:border-gray-800 p-4"
            >
              <div class="flex items-center justify-between mb-4">
                <div class="flex items-center gap-1.5">
                  <h4
                    class="text-[10px] font-black uppercase text-gray-400 tracking-widest flex items-center gap-1.5"
                  >
                    <UIcon name="i-heroicons-bolt" class="w-3.5 h-3.5 text-primary-500" />
                    {{ t('nutrition_fueling_live_energy') }}
                  </h4>
                  <span
                    v-if="currentLevel < 25"
                    class="text-[9px] font-black uppercase text-red-500 animate-pulse ml-2"
                    >{{ t('nutrition_fueling_low_fuel_warning') }}</span
                  >
                </div>
                <UTabs
                  v-model="energyViewIdx"
                  :items="[
                    { label: '%', value: '0' },
                    { label: 'kcal', value: '1' },
                    { label: t('nutrition_fueling_tab_carbs'), value: '2' }
                  ]"
                  size="xs"
                  class="w-32"
                />
              </div>
              <NutritionLiveEnergyChart
                :points="energyPoints"
                :ghost-points="ghostPoints"
                :view-mode="energyViewMode"
              />

              <!-- Legend/Status -->
              <div
                class="flex items-center justify-between text-[9px] font-bold uppercase tracking-widest text-gray-400 px-1 mt-4"
              >
                <div class="flex gap-3">
                  <span class="flex items-center gap-1"
                    ><span class="w-1.5 h-1.5 rounded-full bg-primary-500"></span>
                    {{ t('nutrition_fueling_actual') }}</span
                  >
                  <span class="flex items-center gap-1"
                    ><span
                      class="w-1.5 h-1.5 rounded-full border border-primary-500 border-dashed"
                    ></span>
                    {{ t('nutrition_fueling_predicted') }}</span
                  >
                  <span v-if="ghostPoints.length > 0" class="flex items-center gap-1">
                    <span class="w-1.5 h-1.5 border border-purple-400 border-dashed"></span>
                    {{ t('nutrition_fueling_ghost') }}
                  </span>
                </div>
                <div class="flex gap-3">
                  <span class="flex items-center gap-1">
                    <UIcon name="i-tabler-tools-kitchen-2" class="w-3 h-3 text-green-500" />
                    {{ t('nutrition_fueling_meal') }}
                  </span>
                  <span class="flex items-center gap-1">
                    <UIcon name="i-tabler-bike" class="w-3 h-3 text-red-500" />
                    {{ t('nutrition_fueling_workout') }}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <!-- Meal Recommendation Section -->
          <div
            v-if="mealRecommendation"
            class="bg-purple-50 dark:bg-purple-900/10 border border-purple-100 dark:border-purple-800/30 rounded-xl p-4"
          >
            <div class="flex items-center gap-2 mb-2">
              <UIcon name="i-heroicons-sparkles" class="w-4 h-4 text-purple-500" />
              <h4
                class="text-xs font-black uppercase text-purple-600 dark:text-purple-400 tracking-wider"
              >
                {{ t('nutrition_fueling_advice_header') }}
              </h4>
            </div>
            <div class="space-y-1">
              <p class="text-sm font-bold text-gray-900 dark:text-white">
                {{ mealRecommendation.item }}
              </p>
              <div class="flex items-center gap-3">
                <UBadge color="primary" variant="subtle" size="xs">
                  {{ mealRecommendation.carbs }}{{ t('nutrition_fueling_carbs_unit') }}
                </UBadge>
                <UBadge color="neutral" variant="subtle" size="xs">
                  {{ mealRecommendation.absorptionType }}
                </UBadge>
                <span class="text-[10px] text-gray-500 font-medium uppercase tracking-tight">
                  {{ t('nutrition_fueling_timing', { timing: mealRecommendation.timing }) }}
                </span>
              </div>
              <p class="text-xs text-gray-500 italic mt-2 leading-relaxed">
                {{ mealRecommendationReasoning }}
              </p>
            </div>
          </div>

          <!-- Daily Totals -->
          <div
            class="pt-6 border-t border-gray-100 dark:border-gray-800 grid grid-cols-2 sm:grid-cols-3 gap-3 text-center"
          >
            <div
              class="bg-gray-50 dark:bg-gray-900/50 p-2.5 rounded-xl border border-gray-100 dark:border-gray-800 cursor-pointer hover:border-primary-300 transition-colors group"
              @click="
                () => {
                  void showMacroExplain('Calories')
                }
              "
            >
              <div class="flex items-center justify-center gap-1 mb-1">
                <UIcon name="i-tabler-flame" class="w-3.5 h-3.5 text-orange-500" />
                <div class="text-[10px] uppercase font-bold text-gray-400">
                  {{ t('nutrition_fueling_calories') }}
                </div>
              </div>
              <div class="text-lg font-bold text-gray-900 dark:text-white leading-tight">
                {{ Math.round(nutrition.calories || 0)
                }}<span class="text-[10px] text-gray-400 font-medium"
                  >/{{ Math.round(nutrition.caloriesGoal || 0) }}</span
                >
              </div>
            </div>
            <div
              class="bg-gray-50 dark:bg-gray-900/50 p-2.5 rounded-xl border border-gray-100 dark:border-gray-800 cursor-pointer hover:border-primary-300 transition-colors group"
              @click="
                () => {
                  void showMacroExplain('Carbs')
                }
              "
            >
              <div class="flex items-center justify-center gap-1 mb-1">
                <UIcon name="i-tabler-bread" class="w-3.5 h-3.5 text-yellow-500" />
                <div class="text-[10px] uppercase font-bold text-gray-400">
                  {{ t('nutrition_fueling_carbs') }}
                </div>
              </div>
              <div class="text-lg font-bold text-gray-900 dark:text-white leading-tight">
                {{ Math.round(nutrition.carbs || 0)
                }}<span class="text-[10px] text-gray-400 font-medium"
                  >/{{ Math.round(nutrition.carbsGoal || 0) }}g</span
                >
              </div>
            </div>
            <div
              class="bg-gray-50 dark:bg-gray-900/50 p-2.5 rounded-xl border border-gray-100 dark:border-gray-800 cursor-pointer hover:border-primary-300 transition-colors group"
              @click="
                () => {
                  void showMacroExplain('Protein')
                }
              "
            >
              <div class="flex items-center justify-center gap-1 mb-1">
                <UIcon name="i-tabler-egg" class="w-3.5 h-3.5 text-blue-500" />
                <div class="text-[10px] uppercase font-bold text-gray-400">
                  {{ t('nutrition_fueling_protein') }}
                </div>
              </div>
              <div class="text-lg font-bold text-gray-900 dark:text-white leading-tight">
                {{ Math.round(nutrition.protein || 0)
                }}<span class="text-[10px] text-gray-400 font-medium"
                  >/{{ Math.round(nutrition.proteinGoal || 0) }}g</span
                >
              </div>
            </div>
            <div
              class="bg-gray-50 dark:bg-gray-900/50 p-2.5 rounded-xl border border-gray-100 dark:border-gray-800 cursor-pointer hover:border-primary-300 transition-colors group"
              @click="
                () => {
                  void showMacroExplain('Fat')
                }
              "
            >
              <div class="flex items-center justify-center gap-1 mb-1">
                <UIcon name="i-tabler-droplet" class="w-3.5 h-3.5 text-green-500" />
                <div class="text-[10px] uppercase font-bold text-gray-400">
                  {{ t('nutrition_fueling_fat') }}
                </div>
              </div>
              <div class="text-lg font-bold text-gray-900 dark:text-white leading-tight">
                {{ Math.round(nutrition.fat || 0)
                }}<span class="text-[10px] text-gray-400 font-medium"
                  >/{{ Math.round(nutrition.fatGoal || 0) }}g</span
                >
              </div>
            </div>
            <div
              class="bg-gray-50 dark:bg-gray-900/50 p-2.5 rounded-xl border border-gray-100 dark:border-gray-800 cursor-pointer hover:border-primary-300 transition-colors group"
              @click="
                () => {
                  isHydrationExplainOpen = true
                }
              "
            >
              <div class="flex items-center justify-center gap-1 mb-1">
                <UIcon name="i-tabler-droplet" class="w-3.5 h-3.5 text-blue-400" />
                <div class="text-[10px] uppercase font-bold text-gray-400">
                  {{ t('nutrition_fueling_hydration') }}
                </div>
              </div>
              <div class="text-lg font-bold text-gray-900 dark:text-white leading-tight">
                {{ ((nutrition.waterMl || 0) / 1000).toFixed(1)
                }}<span class="text-[10px] text-gray-400 font-medium"
                  >/{{
                    ((nutrition.fuelingPlan?.dailyTotals?.fluid || 2000) / 1000).toFixed(1)
                  }}L</span
                >
              </div>
            </div>
          </div>

          <div class="pt-6 border-t border-gray-100 dark:border-gray-800">
            <DashboardHydrationQuickCard
              :nutrition="nutrition"
              :settings="settings"
              :date="nutritionDate"
              :loading="loading"
              embedded
              embedded-plain
              :show-header="false"
              :show-journal-button="false"
              :title="t('nutrition_fueling_hydration')"
              @refresh="emit('refresh')"
            />
          </div>
        </div>

        <!-- Right Side: Timeline -->
        <div class="flex h-full flex-col">
          <div
            class="text-xs font-bold text-gray-400 uppercase tracking-widest mb-4 flex items-center gap-2"
          >
            <UIcon name="i-heroicons-clock" class="w-4 h-4" />
            {{ t('nutrition_fueling_timeline_header') }}
          </div>
          <div
            class="flex-1 space-y-3 min-h-[30rem] md:min-h-[42rem] overflow-y-auto pl-4 pr-2 pt-4 pb-8 custom-scrollbar"
          >
            <template v-for="(window, index) in timeline" :key="index">
              <!-- Physical Effort Anchor -->
              <NutritionWorkoutEventCard
                v-if="window.type === 'WORKOUT_EVENT'"
                :workout="window.workout"
                :fuel-state="getWorkoutFuelState(window.workout)"
                class="!pb-2"
              />

              <!-- Fueling Window -->
              <NutritionWindowBlock
                v-else
                :type="window.type"
                :title="formatTitle(window)"
                :start-time="window.startTime"
                :end-time="window.endTime"
                :target-carbs="window.targetCarbs"
                :target-protein="window.targetProtein"
                :target-fat="window.targetFat"
                :target-fluid="window.targetFluid"
                :target-sodium="window.targetSodium"
                :items="window.items"
                :supplements="window.supplements"
                :meals="window.meals"
                :is-locked="false"
                :dietary-constraints="settings ?? null"
                class="!pb-6"
                @add="handleAddItem"
                @add-ai="handleAddItemAi"
                @edit="handleEditItem"
              />
            </template>
          </div>
        </div>
      </div>
    </div>
  </UCard>

  <DashboardGlycogenExplainModal
    v-model="showExplainModal"
    :percentage="tankPercentage"
    :state="glycogenState.state"
    :advice="tankAdvice"
    :breakdown="glycogenState.breakdown"
    :coach-tip="modalCoachTip"
    :projection-note="modalProjectionNote"
  />

  <NutritionMacroExplainModal
    v-if="selectedMacro"
    v-model="isMacroExplainOpen"
    :label="selectedMacro.label"
    :actual="selectedMacro.actual"
    :target="selectedMacro.target"
    :unit="selectedMacro.unit"
    :fuel-state="fuelState"
    :settings="settings"
    :weight="weight || 75"
    :fueling-plan="nutrition?.fuelingPlan"
  />
  <DashboardHydrationExplainModal
    v-model="isHydrationExplainOpen"
    :nutrition="nutrition"
    :settings="settings"
  />

  <NutritionFoodItemModal
    v-model:open="showItemModal"
    :nutrition-id="nutrition?.id"
    :date="nutrition?.date || formatDateUTC(new Date(), 'yyyy-MM-dd')"
    :mode="modalMode"
    :initial-data="modalInitialData"
    @updated="emit('refresh')"
  />
  <NutritionFoodAiModal
    v-model:open="showAiModal"
    :nutrition-id="nutrition?.id"
    :date="nutrition?.date || formatDateUTC(new Date(), 'yyyy-MM-dd')"
    :initial-context="aiModalContext"
    @updated="emit('refresh')"
  />
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { mapNutritionToTimeline } from '~/utils/nutrition-timeline'
  import { ABSORPTION_PROFILES, type AbsorptionType } from '~/utils/nutrition-absorption'

  const props = defineProps<{
    nutrition: any
    workouts?: any[]
    settings?: any
    weight?: number
    loading?: boolean
  }>()

  const emit = defineEmits<{
    refresh: []
  }>()

  const { t } = useTranslate('dashboard')
  const userStore = useUserStore()
  const recommendationStore = useRecommendationStore()
  const { formatDateUTC } = useFormat()
  const toast = useToast()

  const generating = ref(false)
  const showExplainModal = ref(false)
  const isMacroExplainOpen = ref(false)
  const isHydrationExplainOpen = ref(false)
  const selectedMacro = ref<any>(null)

  const showItemModal = ref(false)
  const showAiModal = ref(false)
  const modalMode = ref<'add' | 'edit'>('add')
  const modalInitialData = ref<any>(null)
  const aiModalContext = ref<any>(null)

  const energyViewIdx = ref('0') // '0': %, '1': kcal, '2': carbs
  const nutritionDate = computed(() =>
    props.nutrition?.date
      ? formatDateUTC(props.nutrition.date, 'yyyy-MM-dd')
      : formatDateUTC(new Date(), 'yyyy-MM-dd')
  )
  const energyViewMode = computed(() => {
    if (energyViewIdx.value === '0') return 'percent'
    if (energyViewIdx.value === '1') return 'kcal'
    return 'carbs'
  })

  function handleAddItem(event: { type: string; meals?: string[] }) {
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

  function showMacroExplain(label: string) {
    let actual = 0
    let target = 0
    let unit = 'g'

    if (label === 'Calories') {
      actual = props.nutrition.calories || 0
      target = props.nutrition.caloriesGoal || 2500
      unit = 'kcal'
    } else if (label === 'Carbs') {
      actual = props.nutrition.carbs || 0
      target = props.nutrition.carbsGoal || 0
      unit = 'g'
    } else if (label === 'Protein') {
      actual = props.nutrition.protein || 0
      target = props.nutrition.proteinGoal || 0
      unit = 'g'
    } else if (label === 'Fat') {
      actual = props.nutrition.fat || 0
      target = props.nutrition.fatGoal || 0
      unit = 'g'
    }

    selectedMacro.value = { label, actual, target, unit }
    isMacroExplainOpen.value = true
  }

  const plan = computed(() => props.nutrition?.fuelingPlan)
  const rawMealRecommendation = computed(
    () => recommendationStore.todayRecommendation?.analysisJson?.meal_recommendation
  )

  const hasUpcomingPlannedWorkout = computed(() =>
    (props.workouts || []).some((workout: any) => {
      if (workout.source !== 'planned') return false
      return workout.status !== 'completed_plan' && workout.status !== 'missed'
    })
  )

  const mealRecommendation = computed(() => {
    const candidate = rawMealRecommendation.value
    if (!candidate) return null

    const recommendationText = `${candidate.timing || ''} ${candidate.reasoning || ''}`
    const looksLikePreWorkout = /before\s+your\s+(ride|workout)|pre-?workout|head out/i.test(
      recommendationText
    )

    // Hide stale pre-workout advice once today's planned session is no longer actionable.
    if (!hasUpcomingPlannedWorkout.value && looksLikePreWorkout) {
      return null
    }

    return candidate
  })

  const energyPoints = computed(() => {
    // Priority: Server-provided points (consistent with metabolic chain)
    return props.nutrition?.energyPoints || []
  })

  // Metabolic Ghost Line - Fetched from server
  const ghostPoints = ref<any[]>([])
  const loadingGhost = ref(false)

  async function fetchGhostPoints() {
    const mealRec = mealRecommendation.value
    if (!mealRec || !props.nutrition) {
      ghostPoints.value = []
      return
    }

    loadingGhost.value = true
    try {
      const { points } = await ($fetch as any)('/api/nutrition/simulate-impact', {
        method: 'POST',
        body: {
          date: props.nutrition.date,
          carbs: mealRec.carbs,
          absorptionType: mealRec.absorptionType
        }
      } as any)
      ghostPoints.value = points
    } catch (e) {
      console.error('Failed to fetch ghost points:', e)
      ghostPoints.value = []
    } finally {
      loadingGhost.value = false
    }
  }

  // Watch for recommendation changes to refresh ghost line
  watch(
    mealRecommendation,
    () => {
      fetchGhostPoints()
    },
    { immediate: true }
  )

  const currentLevel = computed(() => {
    const points = energyPoints.value
    if (points.length === 0) return 0
    const nowIdx = points.findIndex((p: any) => p.isFuture)
    const activePoint = nowIdx > 0 ? points[nowIdx - 1] : points[0]
    return activePoint?.level || 0
  })

  const timeline = computed(() => {
    if (!props.nutrition || !plan.value) return []
    const { timezone } = useFormat()

    const timelineWindows = mapNutritionToTimeline(props.nutrition, props.workouts || [], {
      preWorkoutWindow: props.settings?.preWorkoutWindow || 90,
      postWorkoutWindow: props.settings?.postWorkoutWindow || 60,
      baseProteinPerKg: props.settings?.baseProteinPerKg || 1.6,
      baseFatPerKg: props.settings?.baseFatPerKg || 1.0,
      weight: props.weight || 75,
      mealPattern: props.settings?.mealPattern,
      timezone: timezone.value
    })

    const sortLatestFirst =
      userStore.user?.dashboardSettings?.nutritionCharts?.timeline?.sortLatestFirst ?? true

    return [...timelineWindows].sort((a, b) => {
      const direction = sortLatestFirst ? -1 : 1
      return (a.startTime.getTime() - b.startTime.getTime()) * direction
    })
  })

  const glycogenState = computed(() => {
    // Priority: Server-provided summary
    if (props.nutrition?.percentage != null) {
      return {
        percentage: props.nutrition.percentage,
        advice: props.nutrition.advice || '',
        state: props.nutrition.state || 1,
        breakdown: props.nutrition.breakdown || {
          midnightBaseline: 80,
          replenishment: { value: 0, actualCarbs: 0, targetCarbs: 0 },
          depletion: []
        }
      }
    }

    return {
      percentage: 85,
      advice: t.value('nutrition_fueling_loading'),
      state: 1,
      breakdown: {
        midnightBaseline: 80,
        replenishment: { value: 5, actualCarbs: 0, targetCarbs: 300 },
        depletion: []
      }
    }
  })

  const tankPercentage = computed(() => glycogenState.value.percentage)
  const tankAdvice = computed(() => glycogenState.value.advice)
  const chainAnchoredDays = computed(() => props.nutrition?.chainCalibration?.anchoredDays || 0)
  const isChainCalibrating = computed(() => !!props.nutrition?.chainCalibration?.isCalibrating)
  const chainCalibrationTooltip = computed(() => {
    const anchored = chainAnchoredDays.value
    const confidence = props.nutrition?.chainCalibration?.confidence || 'CALIBRATING'
    const confidenceLabels: Record<string, string> = {
      high: t.value('nutrition_fueling_confidence_high'),
      medium: t.value('nutrition_fueling_confidence_medium'),
      low: t.value('nutrition_fueling_confidence_low'),
      calibrating: t.value('nutrition_fueling_confidence_calibrating')
    }
    return t.value('nutrition_fueling_tank_calibration_tooltip', {
      anchored,
      confidence: confidenceLabels[confidence.toLowerCase()] || confidence.toLowerCase()
    })
  })

  const nextPlannedWindow = computed(() => {
    const windows = Array.isArray(props.nutrition?.fuelingPlan?.windows)
      ? props.nutrition.fuelingPlan.windows
      : []
    const now = Date.now()
    return windows
      .filter((w: any) => {
        const endTs = new Date(w.endTime).getTime()
        return Number.isFinite(endTs) && endTs > now && (w.targetCarbs || 0) > 0
      })
      .sort(
        (a: any, b: any) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
      )[0]
  })

  const modalCoachTip = computed(() => {
    const tank = tankPercentage.value
    const nextWindow = nextPlannedWindow.value
    if (tank < 35 && nextWindow) {
      const startTs = new Date(nextWindow.startTime).getTime()
      const minsToStart = Math.round((startTs - Date.now()) / 60000)
      const windowLabels: Record<string, string> = {
        PRE_WORKOUT: t.value('nutrition_fueling_window_pre'),
        INTRA_WORKOUT: t.value('nutrition_fueling_window_intra'),
        POST_WORKOUT: t.value('nutrition_fueling_window_post'),
        TRANSITION: t.value('nutrition_fueling_window_transition'),
        DAILY_BASE: t.value('nutrition_fueling_window_base')
      }
      const windowLabel =
        windowLabels[nextWindow.type] ||
        String(nextWindow.type || 'fueling')
          .replaceAll('_', ' ')
          .toLowerCase()
      const targetCarbs = Math.round(nextWindow.targetCarbs || 0)
      const immediateCarbs = Math.max(20, Math.min(45, Math.round(targetCarbs * 0.4)))
      const values = {
        window: windowLabel,
        target: targetCarbs,
        grams: immediateCarbs
      }
      return minsToStart <= 0
        ? t.value('nutrition_fueling_tip_window_active', values)
        : t.value('nutrition_fueling_tip_window_upcoming', { ...values, minutes: minsToStart })
    }
    return undefined
  })

  const modalProjectionNote = computed(() => {
    if (!nextPlannedWindow.value) return undefined
    return t.value('nutrition_fueling_projection_note')
  })

  const mealRecommendationReasoning = computed(() => {
    const raw = mealRecommendation.value?.reasoning || ''
    if (!raw) return ''

    const liveTank = tankPercentage.value
    const replaced = raw.replace(
      /(tank\s*now[^0-9]{0,20})(\d{1,3})%/i,
      (_m: string, p1: string) => `${p1}${liveTank}%`
    )

    if (replaced !== raw) return replaced

    return t.value('nutrition_fueling_live_tank', { text: raw, percent: liveTank })
  })

  const tankColorClass = computed(() => {
    if (tankPercentage.value > 70) return 'text-green-500'
    if (tankPercentage.value > 30) return 'text-orange-500'
    return 'text-red-500 font-bold animate-pulse'
  })

  const tankBarClass = computed(() => {
    if (tankPercentage.value > 70) return 'bg-green-500'
    if (tankPercentage.value > 30) return 'bg-orange-500'
    return 'bg-red-500'
  })

  function getWorkoutFuelState(workout: any) {
    if (!workout) return 1
    const intensity = workout.workIntensity || 0.65
    if (intensity > 0.85) return 3
    if (intensity > 0.6) return 2
    return 1
  }

  function formatTitle(window: any) {
    if (window.type === 'TRANSITION') return t.value('nutrition_fueling_window_transition')
    if (window.type === 'DAILY_BASE') return t.value('nutrition_fueling_window_base')
    if (window.type === 'WORKOUT_EVENT')
      return window.workout?.title || t.value('nutrition_fueling_workout')

    const typeMap: Record<string, string> = {
      PRE_WORKOUT: t.value('nutrition_fueling_window_pre'),
      INTRA_WORKOUT: t.value('nutrition_fueling_window_intra'),
      POST_WORKOUT: t.value('nutrition_fueling_window_post')
    }

    const typeStr = typeMap[window.type] || window.type
    return window.workoutTitle ? `${typeStr}: ${window.workoutTitle}` : typeStr
  }

  async function handleGenerate() {
    generating.value = true
    try {
      const response = await ($fetch as any)('/api/nutrition/generate-plan', {
        method: 'POST'
      })

      if (response.success) {
        toast.add({
          title: t.value('nutrition_fueling_generation_started'),
          description: response.message,
          color: 'success'
        })
      } else {
        toast.add({
          title: t.value('nutrition_fueling_no_workout'),
          description: response.message,
          color: 'warning'
        })
      }
      emit('refresh')
    } catch (e: any) {
      toast.add({
        title: t.value('nutrition_fueling_generation_failed'),
        description: e.data?.message || e.message,
        color: 'error'
      })
    } finally {
      generating.value = false
    }
  }

  const fuelState = computed(() => {
    // Priority 1: Plan totals (Newest implementation)
    if (props.nutrition?.fuelingPlan?.dailyTotals?.fuelState) {
      return props.nutrition.fuelingPlan.dailyTotals.fuelState
    }
    // `nutrition.state` is deliberately not consulted here. It is the glycogen tank's depletion
    // tier from the live status (3 means empty), not the plan's fuel state (3 means a high-carb
    // performance day) - the two run in opposite directions, so a depleted athlete was labelled
    // "Performance". There is no such column on the nutrition record either.

    if (!plan.value) return 1

    // Priority 3: Scan ALL windows (handles merged TRANSITION windows)
    const allDescriptions = plan.value.windows?.map((w: any) => w.description || '').join(' ') || ''
    if (allDescriptions.includes('Fuel State 3')) return 3
    if (allDescriptions.includes('Fuel State 2')) return 2
    if (allDescriptions.includes('Fuel State 1')) return 1

    return 1
  })

  const stateLabel = computed(() => {
    if (!plan.value) return t.value('nutrition_fueling_no_plan')
    switch (fuelState.value) {
      case 3:
        return t.value('nutrition_fueling_state_performance')
      case 2:
        return t.value('nutrition_fueling_state_steady')
      default:
        return t.value('nutrition_fueling_state_eco')
    }
  })

  const strategy = computed(() => {
    if (!plan.value) return null
    return plan.value.notes?.find((n: string) => n.includes('Protocol'))?.split(':')[0] || null
  })
</script>

<style scoped>
  @keyframes shimmer {
    0% {
      transform: translateX(-100%);
    }

    100% {
      transform: translateX(100%);
    }
  }

  .animate-shimmer {
    animation: shimmer 2s infinite;
  }

  .custom-scrollbar::-webkit-scrollbar {
    width: 4px;
  }

  .custom-scrollbar::-webkit-scrollbar-track {
    background: transparent;
  }

  .custom-scrollbar::-webkit-scrollbar-thumb {
    background: #e2e8f0;
    border-radius: 10px;
  }

  .dark .custom-scrollbar::-webkit-scrollbar-thumb {
    background: #334155;
  }
</style>
