<template>
  <UCard
    :ui="{ header: 'pb-4 sm:pb-4', body: 'p-0 sm:p-0' }"
    class="overflow-hidden"
    :aria-busy="loading"
  >
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <div>
            <div class="flex items-center gap-2">
              <h3 class="text-base font-semibold text-highlighted">
                {{ t('weekly_plan_title') }}
              </h3>
              <div class="flex items-center gap-1">
                <UButton
                  :aria-label="$t({ key: 'a11y_previous', ns: 'common' })"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  icon="i-ph-caret-left-bold"
                  @click="
                    () => {
                      void emit('prev-week')
                    }
                  "
                />
                <UButton
                  :aria-label="$t({ key: 'a11y_next', ns: 'common' })"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  icon="i-ph-caret-right-bold"
                  @click="
                    () => {
                      void emit('next-week')
                    }
                  "
                />
              </div>
            </div>
            <p class="text-xs font-medium text-muted">
              {{
                formatLocalizedDateRange(parseISO(startDate), parseISO(endDate), {
                  month: 'short',
                  day: 'numeric'
                })
              }}
            </p>
          </div>
        </div>

        <div class="flex flex-wrap gap-2">
          <UButton
            color="primary"
            variant="solid"
            size="xs"
            icon="i-ph-sparkle-bold"
            :loading="generating"
            @click="
              () => {
                void emit('generate-draft')
              }
            "
          >
            {{ t('generate_draft') }}
          </UButton>
          <UButton
            color="neutral"
            variant="outline"
            size="xs"
            icon="i-ph-shopping-cart-bold"
            @click="
              () => {
                void emit('open-grocery')
              }
            "
          >
            {{ t('grocery_list') }}
          </UButton>
          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            icon="i-ph-arrows-clockwise-bold"
            :loading="loading"
            @click="
              () => {
                void refresh()
              }
            "
          >
            {{ t('sync') }}
          </UButton>
        </div>
      </div>
    </template>

    <div
      v-if="!planLoaded && !loadError"
      class="space-y-3 border-t border-default p-4 sm:p-5"
      data-testid="plan-loading"
    >
      <USkeleton v-for="day in 7" :key="day" class="h-12 w-full" />
    </div>

    <div
      v-if="planLoaded && hasPlan"
      class="grid grid-cols-2 gap-3 border-t border-default px-4 py-3 sm:grid-cols-4 sm:px-5"
    >
      <div>
        <p class="text-xs font-medium text-muted">
          {{ t('days_complete') }}
        </p>
        <p data-testid="plan-days-complete" class="text-lg font-semibold">
          {{ weeklyStats.daysComplete }}
        </p>
      </div>
      <div>
        <p class="text-xs font-medium text-muted">
          {{ t('days_gaps') }}
        </p>
        <p class="text-lg font-semibold" :class="weeklyStats.daysWithGaps > 0 && 'text-warning'">
          {{ weeklyStats.daysWithGaps }}
        </p>
      </div>
      <div>
        <p class="text-xs font-medium text-muted">
          {{ t('planned_target') }}
        </p>
        <p class="text-lg font-semibold">
          {{ formatNumber(weeklyStats.plannedCarbs) }} /
          {{ formatNumber(weeklyStats.targetCarbs) }} g
        </p>
      </div>
      <div>
        <p class="text-xs font-medium text-muted">
          {{ t('sync_age') }}
        </p>
        <p
          data-testid="plan-sync-age"
          class="text-lg font-semibold"
          :class="planSyncStale ? 'text-warning' : ''"
        >
          {{ planSyncAgeLabel }}
        </p>
        <p v-if="planSyncStale" class="text-2xs font-semibold text-warning">
          {{ t('resync') }}
        </p>
      </div>
    </div>

    <div
      v-if="loadError"
      class="m-3 flex items-center justify-between gap-3 rounded-lg bg-error/5 p-3 text-sm text-error"
    >
      <span>{{ t('week_load_error') }}</span>
      <UButton
        size="xs"
        color="error"
        variant="soft"
        icon="i-ph-arrows-clockwise-bold"
        @click="refresh"
      >
        {{ $t({ key: 'retry', ns: 'common' }) }}
      </UButton>
    </div>

    <p
      v-if="planLoaded && !hasPlan"
      class="border-t border-default px-4 py-4 text-sm text-muted sm:px-5"
    >
      {{ t('week_empty') }}
    </p>

    <div v-if="planLoaded" class="overflow-x-auto">
      <table class="w-full border-collapse text-left max-sm:block">
        <thead class="max-sm:sr-only">
          <tr class="border-b border-default bg-muted">
            <th class="w-44 p-3 sm:pl-5 text-xs font-medium text-muted">
              {{ t('col_day') }}
            </th>
            <th class="p-3 text-xs font-medium text-muted">
              {{ t('col_training') }}
            </th>
            <th class="p-3 text-xs font-medium text-muted">
              {{ t('col_fueling_plan') }}
            </th>
            <th class="w-44 p-3 text-right sm:pr-5 text-xs font-medium text-muted">
              {{ t('col_target') }}
            </th>
          </tr>
        </thead>
        <tbody class="divide-y divide-default border-t border-default max-sm:block">
          <tr
            v-for="day in planDays"
            :key="day.date"
            data-mouse-shortcut
            data-testid="plan-day-row"
            :data-date="day.date"
            :data-state="day.state"
            :data-total-carbs="day.totalCarbs"
            :data-loaded="planLoaded ? 'true' : 'false'"
            class="cursor-pointer transition-colors hover:bg-muted max-sm:grid max-sm:grid-cols-[1fr_auto] max-sm:gap-x-4 max-sm:gap-y-2 max-sm:p-4"
            @click="
              () => {
                void openDayDrawer(day)
              }
            "
          >
            <td class="align-top max-sm:p-0 sm:p-3 sm:pl-5">
              <p class="text-xs font-medium text-muted">
                {{ formatLocalizedDate(parseISO(day.date), { weekday: 'short' }) }}
              </p>
              <div class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                <p class="whitespace-nowrap text-sm font-semibold">
                  <button
                    type="button"
                    class="text-left hover:underline"
                    @click.stop="openDayDrawer(day)"
                  >
                    {{
                      formatLocalizedDate(parseISO(day.date), { month: 'short', day: 'numeric' })
                    }}
                  </button>
                </p>
                <UBadge v-if="day.windows.length" color="neutral" variant="soft" size="xs">
                  {{ stateLabel(day.state) }}
                </UBadge>
              </div>
            </td>

            <td class="align-top max-sm:order-3 max-sm:col-span-2 max-sm:p-0 sm:p-3">
              <div v-if="day.workouts.length" class="space-y-1">
                <p v-for="w in day.workouts" :key="w.id" class="text-sm font-medium text-default">
                  {{ w.title }}
                </p>
                <div class="flex flex-wrap gap-2 text-xs font-medium text-muted">
                  <span v-if="sumDurationSec(day.workouts) > 0"
                    >{{ Math.round(sumDurationSec(day.workouts) / 60) }} min</span
                  >
                  <span v-if="sumTss(day.workouts) > 0"
                    >{{ formatNumber(sumTss(day.workouts)) }} TSS</span
                  >
                  <span>{{ day.trainingSourceLabel }}</span>
                </div>
              </div>
              <div
                v-else-if="day.hasWorkoutWindows"
                class="flex items-center gap-1.5 text-xs text-warning"
              >
                <UIcon name="i-ph-warning-bold" class="size-3" />
                <span>{{ t('no_workout_found') }}</span>
              </div>
              <div v-else class="flex items-center gap-1.5 text-xs text-muted">
                <UIcon name="i-ph-coffee-bold" class="size-3" />
                <span>{{ t('rest_day') }}</span>
              </div>
            </td>

            <td class="align-top max-sm:order-4 max-sm:col-span-2 max-sm:p-0 sm:p-3">
              <div class="space-y-2">
                <div v-if="day.windows.length" class="flex flex-wrap items-center gap-1">
                  <button
                    v-for="(win, idx) in day.windows"
                    :key="`${day.date}-${win.type}-${win.label || ''}-${idx}`"
                    :aria-label="windowTooltip(win)"
                    type="button"
                    class="group relative"
                    @click.stop="openDayDrawer(day, win)"
                  >
                    <UTooltip :text="windowTooltip(win)">
                      <span
                        class="inline-flex items-center justify-center rounded-full border-2 transition-all"
                        :class="pipClass(win.status)"
                      >
                        <span
                          class="block size-2.5 rounded-full"
                          :class="pipInnerClass(win.status)"
                        />
                      </span>
                    </UTooltip>
                  </button>
                  <UBadge
                    v-if="day.criticalMissingCount > 0"
                    color="warning"
                    variant="soft"
                    size="xs"
                    class="ml-1 font-semibold"
                  >
                    {{ t('critical_missing', { count: day.criticalMissingCount }) }}
                  </UBadge>
                </div>
                <p v-if="day.keyMeals.length" class="line-clamp-2 text-sm text-default">
                  {{ day.keyMeals.join(', ') }}
                </p>
                <p v-else-if="day.windows.length" class="text-xs font-medium text-muted">
                  {{ t('no_meals_selected') }}
                </p>
                <NutritionExcludedFoodWarning
                  v-if="day.windows.some((win) => win.meal?.namesExcludedFood)"
                />
              </div>
            </td>

            <td class="text-right align-top max-sm:order-2 max-sm:p-0 sm:p-3 sm:pr-5">
              <p v-if="!day.totalCarbs" class="text-sm text-muted">–</p>
              <p v-else class="text-sm font-semibold tabular-nums text-highlighted">
                {{ formatNumber(day.totalCarbs) }} g
              </p>
              <p v-if="day.totalCarbs" class="text-xs font-medium tabular-nums text-muted">
                {{ t('grams_planned', { grams: formatNumber(day.plannedCarbs) }) }}
              </p>
              <UProgress
                v-if="day.totalCarbs"
                :aria-label="t('col_target')"
                :model-value="targetProgress(day)"
                size="xs"
                :color="day.criticalMissingCount > 0 ? 'warning' : 'primary'"
                class="mt-1"
              />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </UCard>

  <USlideover
    v-model:open="drawerOpen"
    side="right"
    :title="drawerTitle"
    :description="t('drawer_desc')"
    :ui="{ footer: 'flex-wrap' }"
  >
    <template #body>
      <div v-if="activeDay" class="space-y-4">
        <section>
          <div class="mb-2 flex items-center justify-between gap-2">
            <h3 class="text-base font-semibold text-highlighted">{{ t('col_training') }}</h3>
            <UBadge v-if="activeDay.windows.length" color="neutral" variant="soft" size="sm">
              {{ stateLabel(activeDay.state) }}
            </UBadge>
          </div>
          <div v-if="activeDay.workouts.length" class="divide-y divide-default">
            <div
              v-for="workout in activeDay.workouts"
              :key="workout.id"
              class="flex items-center justify-between py-3 first:pt-0 last:pb-0"
            >
              <p class="max-w-[220px] truncate text-sm font-semibold">{{ workout.title }}</p>
              <p class="text-xs text-muted">
                <span v-if="workout.durationSec"
                  >{{ Math.round(workout.durationSec / 60) }} min</span
                >
                <span v-if="workout.tss" class="ml-2">{{ Math.round(workout.tss) }} TSS</span>
              </p>
            </div>
          </div>
          <p v-else-if="activeDay.hasWorkoutWindows" class="text-sm text-warning">
            {{ t('no_workout_day') }}
          </p>
          <p v-else class="text-sm text-muted">{{ t('rest_baseline') }}</p>
        </section>

        <section>
          <div class="mb-1 flex items-center justify-between gap-2">
            <h3 class="text-base font-semibold text-highlighted">{{ t('col_fueling_plan') }}</h3>
            <UBadge
              v-if="activeDay.criticalMissingCount > 0"
              color="warning"
              variant="soft"
              size="xs"
            >
              {{ t('critical_missing', { count: activeDay.criticalMissingCount }) }}
            </UBadge>
          </div>

          <p v-if="!activeDay.windows.length" class="text-sm text-muted">
            {{ t('timeline_empty') }}
          </p>
          <div class="divide-y divide-default">
            <div
              v-for="(win, idx) in activeDay.windows"
              :key="`${activeDay.date}-${win.type}-${win.label || ''}-${idx}`"
              data-testid="plan-window-row"
              :data-window-key="win.windowKey || win.type"
              :data-window-kcal="win.targetKcal"
              :data-window-start="win.startTime || ''"
              :data-window-status="win.status"
              class="-mx-2 px-2 py-3"
              :class="{ 'bg-muted': selectedWindowKey === windowKey(win, idx) }"
            >
              <div class="flex items-center justify-between gap-2">
                <div>
                  <p class="text-sm font-semibold">
                    <span
                      v-if="formatWindowTime(win)"
                      data-testid="plan-window-time"
                      class="mr-2 tabular-nums text-muted"
                    >
                      {{ formatWindowTime(win) }}
                    </span>
                    {{ formatWindowLabel(win) }}
                  </p>
                  <p class="text-xs font-medium text-muted">
                    {{ t('item_macros', { carbs: win.targetCarbs, protein: win.targetProtein }) }}
                    · {{ formatNumber(win.targetKcal) }} kcal
                  </p>
                </div>
                <UBadge
                  v-if="win.status !== 'target'"
                  :color="statusBadgeColor(win.status)"
                  variant="soft"
                  size="xs"
                >
                  {{ statusLabel(win.status) }}
                </UBadge>
              </div>
              <div v-if="win.mealTitle" class="mt-1">
                <p class="text-xs text-default">{{ win.mealTitle }}</p>
                <NutritionExcludedFoodWarning v-if="win.meal?.namesExcludedFood" />
                <UButton
                  v-if="hasMealDetails(win)"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  class="mt-1"
                  :icon="isMealExpanded(win, idx) ? 'i-ph-caret-up-bold' : 'i-ph-caret-down-bold'"
                  @click="
                    () => {
                      void toggleMealDetails(win, idx)
                    }
                  "
                >
                  {{ isMealExpanded(win, idx) ? t('hide_meal_details') : t('view_meal_details') }}
                </UButton>
                <div v-if="hasMealDetails(win) && isMealExpanded(win, idx)" class="mt-2">
                  <div class="grid grid-cols-3 gap-2 text-xs font-medium text-muted">
                    <span>{{
                      t('grams_carbs', {
                        grams: formatNumber(win.meal?.totals?.carbs || 0, 1, { trimZeros: true })
                      })
                    }}</span>
                    <span>{{
                      t('grams_protein', {
                        grams: formatNumber(win.meal?.totals?.protein || 0, 1, { trimZeros: true })
                      })
                    }}</span>
                    <span>{{ formatNumber(win.meal?.totals?.kcal || 0) }} kcal</span>
                  </div>
                  <p
                    v-if="Number(win.meal?.prepMinutes || 0) > 0 || win.meal?.absorptionType"
                    class="mt-1 text-xs text-muted"
                  >
                    {{ t(absorptionNoteKey(win.meal?.absorptionType)) }}
                    <span v-if="Number(win.meal?.prepMinutes || 0) > 0">
                      •
                      {{ t('prep_minutes', { minutes: Number(win.meal?.prepMinutes || 0) }) }}</span
                    >
                  </p>
                  <div
                    v-if="Array.isArray(win.meal?.ingredients) && win.meal.ingredients.length"
                    class="mt-2"
                  >
                    <p class="text-xs font-medium text-muted">
                      {{ t('ingredients_heading') }}
                    </p>
                    <div class="mt-1 flex flex-wrap gap-1">
                      <UBadge
                        v-for="ingredient in win.meal.ingredients"
                        :key="`${ingredient.item || ingredient.name}-${ingredient.quantity}-${ingredient.unit}`"
                        size="xs"
                        color="neutral"
                        variant="subtle"
                      >
                        {{ mealIngredientQuantity(win.meal, ingredient) }}{{ ingredient.unit }}
                        {{ ingredient.item || ingredient.name }}
                      </UBadge>
                    </div>
                  </div>
                  <p v-if="win.meal?.reasoning" class="mt-2 text-xs text-muted">
                    {{ win.meal.reasoning }}
                  </p>
                </div>
                <div class="mt-2 flex flex-wrap gap-2">
                  <UButton
                    v-if="win.status === 'planned'"
                    size="xs"
                    color="neutral"
                    variant="outline"
                    icon="i-ph-check-bold"
                    @click="
                      () => {
                        void updateMealStatus(win, 'complete')
                      }
                    "
                  >
                    {{ t('mark_done') }}
                  </UButton>
                  <UButton
                    v-if="win.status === 'planned'"
                    size="xs"
                    color="neutral"
                    variant="outline"
                    icon="i-ph-skip-forward-bold"
                    @click="
                      () => {
                        void updateMealStatus(win, 'skip')
                      }
                    "
                  >
                    {{ t('skip') }}
                  </UButton>
                  <UButton
                    v-if="win.planMealId"
                    size="xs"
                    color="neutral"
                    variant="ghost"
                    icon="i-ph-arrows-clockwise-bold"
                    @click="
                      () => {
                        if (activeDay) void emitSuggestWindow(activeDay.date, win)
                      }
                    "
                  >
                    {{ t('replace') }}
                  </UButton>
                  <UButton
                    v-if="win.planMealId && win.status !== 'done'"
                    size="xs"
                    color="neutral"
                    variant="ghost"
                    icon="i-ph-lock-simple-open-bold"
                    @click="
                      () => {
                        void updateMealStatus(win, 'unlock')
                      }
                    "
                  >
                    {{ t('unlock') }}
                  </UButton>
                </div>
              </div>
              <div
                v-else-if="win.status !== 'done' && (win.targetCarbs > 0 || win.targetProtein > 0)"
                class="mt-2"
              >
                <UButton
                  size="xs"
                  variant="outline"
                  color="neutral"
                  @click="
                    () => {
                      if (activeDay) void emitSuggestWindow(activeDay.date, win)
                    }
                  "
                >
                  {{ t('suggest_meal') }}
                </UButton>
              </div>
            </div>
          </div>
        </section>
      </div>
    </template>
    <template v-if="activeDay" #footer>
      <UButton color="neutral" variant="outline" :to="`/nutrition/${activeDay.date}`">
        {{ t('open_day_planner') }}
      </UButton>
      <UButton
        color="primary"
        icon="i-ph-sparkle-bold"
        @click="
          () => {
            void emit('generate-draft')
          }
        "
      >
        {{ t('regenerate_missing') }}
      </UButton>
    </template>
  </USlideover>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { absorptionNoteKey } from '~/utils/nutrition-absorption'
  import { addDays, format, parseISO } from 'date-fns'
  import { mealOfWindow, resolveWindowKey, windowWorkoutIds } from '#shared/window-keys'
  import { mealIngredientQuantity } from '#shared/meal-share'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('nutrition')
  const { formatLocalizedDate, formatLocalizedDateRange } = useLocalizedDate()

  const { windowName } = useFuelingWindowName()
  const { formatDate } = useFormat()
  const toast = useToast()
  const userStore = useUserStore()
  const integrationStore = useIntegrationStore()
  onMounted(() => {
    if (!integrationStore.integrationStatus) void integrationStore.fetchStatus()
  })

  interface DayWorkout {
    id: string
    title: string
    durationSec?: number | null
    tss?: number | null
    source?: string
    syncStatus?: string | null
  }

  type WindowStatus = 'target' | 'planned' | 'done' | 'skipped'

  interface FuelWindow {
    type: string
    windowKey?: string
    label?: string
    slotName?: string
    startTime?: string
    endTime?: string
    targetCarbs: number
    targetProtein: number
    targetKcal: number
    mealTitle: string
    meal?: any | null
    planMealId?: string | null
    planMealStatus?: string | null
    /** The day the window is planned with, when it is eaten on the day before or after. */
    planDate?: string
    plannedWorkoutIds?: string[]
    status: WindowStatus
  }

  interface PlanDay {
    date: string
    workouts: DayWorkout[]
    trainingSourceLabel: string
    windows: FuelWindow[]
    totalCarbs: number
    plannedCarbs: number
    state: number
    keyMeals: string[]
    hasWorkoutWindows: boolean
    criticalMissingCount: number
    missingCount: number
    plannableCount: number
  }

  const props = defineProps<{
    startDate: string
    endDate: string
    generating?: boolean
  }>()

  const emit = defineEmits<{
    (e: 'generate-draft' | 'open-grocery' | 'prev-week' | 'next-week' | 'plan-changed'): void
    (e: 'suggest-window', window: any): void
  }>()

  const loading = ref(false)
  /** True once a fetch has settled, so the grid can distinguish "empty" from "not loaded yet". */
  const planLoaded = ref(false)
  /** A failed fetch used to render as an authoritative-looking empty week; surface it instead. */
  const loadError = ref(false)
  const plan = ref<any>(null)
  const workoutsByDate = ref<Record<string, DayWorkout[]>>({})
  const drawerOpen = ref(false)
  const activeDayDate = ref('')
  const selectedWindowKey = ref('')
  const expandedMealKeys = ref<string[]>([])

  function toDateKey(value: unknown) {
    if (!value) return ''
    if (typeof value === 'string') {
      if (value.length >= 10) return value.slice(0, 10)
      return ''
    }
    const parsed = new Date(value as any)
    if (Number.isNaN(parsed.getTime())) return ''
    return format(parsed, 'yyyy-MM-dd')
  }

  function isLoggedMeal(meal: any) {
    return Boolean(
      meal?.mealJson?.isLogged ||
      meal?.mealJson?.loggedAt ||
      meal?.mealJson?.completedAt ||
      meal?.status === 'COMPLETED'
    )
  }

  /**
   * Windows are ordered by clock time. Ordering by type instead used to render a two-session day
   * as PRE PRE INTRA INTRA POST POST, which reads nothing like the day you actually eat.
   */
  function compareWindowsByTime(a: FuelWindow, b: FuelWindow) {
    const aTime = a.startTime ? new Date(a.startTime).getTime() : Number.MAX_SAFE_INTEGER
    const bTime = b.startTime ? new Date(b.startTime).getTime() : Number.MAX_SAFE_INTEGER
    if (aTime !== bTime) return aTime - bTime
    return String(a.windowKey || a.type).localeCompare(String(b.windowKey || b.type))
  }

  function formatWindowTime(window: FuelWindow) {
    if (!window.startTime) return ''
    const parsed = new Date(window.startTime)
    if (Number.isNaN(parsed.getTime())) return ''
    return formatDate(parsed, 'HH:mm')
  }

  function toWindowStatus(meal: any): WindowStatus {
    if (!meal) return 'target'
    const status = String(meal.status || '').toUpperCase()
    if (status === 'SKIPPED') return 'skipped'
    if (status === 'DONE' || isLoggedMeal(meal)) return 'done'
    return 'planned'
  }

  function isWindowOver(window: FuelWindow) {
    const end = new Date(window.endTime || window.startTime || '').getTime()
    return end <= Date.now()
  }

  function hasAssignedMeal(window: FuelWindow) {
    return window.status === 'planned' || window.status === 'done'
  }

  function mealCarbs(window: FuelWindow) {
    return Number(window.meal?.totals?.carbs || 0)
  }

  function isWorkoutWindow(type: string) {
    const normalized = String(type || '').toUpperCase()
    return (
      normalized === 'PRE_WORKOUT' ||
      normalized === 'INTRA_WORKOUT' ||
      normalized === 'POST_WORKOUT'
    )
  }

  /**
   * The plan already carries the fuel state the engine chose. Recomputing it here from absolute
   * carb thresholds contradicted the server for anyone who is not around 75kg, so those thresholds
   * are only a fallback for days the engine has not costed yet - and even then they scale by
   * bodyweight rather than assuming one.
   */
  function getFuelState(daySummary: any, totalCarbs: number, weightKg: number) {
    const fromPlan = Number(daySummary?.fuelingPlan?.dailyTotals?.fuelState)
    if (Number.isFinite(fromPlan) && fromPlan >= 1) return fromPlan

    const weight = weightKg > 0 ? weightKg : 75
    const gramsPerKg = totalCarbs / weight
    if (gramsPerKg >= 6.5) return 3
    if (gramsPerKg >= 4.2) return 2
    return 1
  }

  let latestFetch = 0

  async function fetchPlan() {
    const fetchId = ++latestFetch
    loading.value = true
    loadError.value = false
    try {
      const [planData, workoutsData] = await Promise.all([
        ($fetch as any)('/api/nutrition/plan', {
          query: {
            start: props.startDate,
            end: props.endDate
          }
        }),
        ($fetch as any)('/api/workouts/planned/range', {
          query: {
            start: props.startDate,
            end: props.endDate
          }
        })
      ])

      // The athlete may have moved on to another week.
      if (fetchId !== latestFetch) return

      plan.value = planData

      const mappedWorkouts = (workoutsData?.workouts || []).reduce(
        (acc: Record<string, DayWorkout[]>, workout: any) => {
          const dateKey = toDateKey(workout.date)
          if (!dateKey) return acc
          if (!acc[dateKey]) acc[dateKey] = []
          acc[dateKey].push({
            id: workout.id,
            title: workout.title,
            durationSec: workout.durationSec,
            tss: workout.tss,
            source: workout.source,
            syncStatus: workout.syncStatus
          })
          return acc
        },
        {}
      )
      workoutsByDate.value = mappedWorkouts
      planLoaded.value = true
    } catch (e) {
      if (fetchId !== latestFetch) return
      console.error('Failed to fetch weekly nutrition dashboard data:', e)
      loadError.value = true
    } finally {
      if (fetchId === latestFetch) loading.value = false
    }
  }

  const planDays = computed<PlanDay[]>(() => {
    const days: PlanDay[] = []
    let current = parseISO(props.startDate)
    const end = parseISO(props.endDate)

    while (current <= end) {
      const dateKey = format(current, 'yyyy-MM-dd')
      const daySummary = plan.value?.summaryJson?.days?.find((d: any) => d.date === dateKey)
      const dayMeals =
        plan.value?.meals?.filter(
          (meal: any) => (meal.eatingDate || toDateKey(meal.date)) === dateKey
        ) || []
      const planDateOf = (meal: any) => {
        const planDate = toDateKey(meal.date)
        return planDate === dateKey ? undefined : planDate
      }

      const fallbackWindows: FuelWindow[] = dayMeals.map((meal: any) => {
        const mealJson = meal.mealJson || {}
        const totals = mealJson.totals || {}
        const slotName = String(meal.windowType || '').startsWith('DAILY_BASE:')
          ? String(meal.windowType).split(':')[1]?.replace(/-/g, ' ')
          : ''
        const logged = isLoggedMeal(meal)

        return {
          type: meal.windowType,
          windowKey: meal.windowType,
          slotName,
          label: slotName || meal.windowType,
          startTime: meal.scheduledAt || undefined,
          targetCarbs: Number(totals.carbs || 0),
          targetProtein: Number(totals.protein || 0),
          targetKcal: Number(totals.kcal || 0),
          mealTitle: mealJson.title || '',
          meal: mealJson || null,
          planMealId: meal.id,
          planMealStatus: meal.status || null,
          planDate: planDateOf(meal),
          status: toWindowStatus(meal)
        }
      })

      const summaryWindowsRaw = daySummary?.fuelingPlan?.windows
      // Keys are unique within the day a window is planned with, not within the day it is eaten on.
      const planDayOf = (planDate?: string) => ({
        meals: dayMeals.filter((meal: any) => planDateOf(meal) === planDate),
        windows: summaryWindowsRaw.filter((window: any) => window.planDate === planDate)
      })
      const summaryWindows: FuelWindow[] = Array.isArray(summaryWindowsRaw)
        ? summaryWindowsRaw.map((window: any) => {
            const { meals, windows } = planDayOf(window.planDate)
            const matchingMeal: any = mealOfWindow(meals, window, windows)
            const mealJson = matchingMeal?.mealJson || {}
            const totals = mealJson.totals || {}
            return {
              type: window.type,
              windowKey: resolveWindowKey(window),
              label: window.label,
              slotName: window.slotName,
              startTime: window.startTime,
              endTime: window.endTime,
              targetCarbs: Number(window.targetCarbs ?? totals.carbs ?? 0),
              targetProtein: Number(window.targetProtein ?? totals.protein ?? 0),
              targetKcal: Number(window.targetKcal ?? totals.kcal ?? 0),
              mealTitle: mealJson.title || '',
              meal: mealJson || null,
              planMealId: matchingMeal?.id || null,
              planMealStatus: matchingMeal?.status || null,
              planDate: window.planDate,
              plannedWorkoutIds: windowWorkoutIds(window),
              // Enough was logged for it, so a draft planned no meal there.
              status: !matchingMeal && window.isCovered ? 'done' : toWindowStatus(matchingMeal)
            }
          })
        : []

      const baseWindows = summaryWindows.length > 0 ? summaryWindows : fallbackWindows

      // Compared with the raw windows: only those carry the sessions they belong to, and a meal of
      // a removed session must not count as shown in the window that took over its key.
      const unmatchedLockedMeals =
        summaryWindows.length > 0
          ? dayMeals.filter(
              (meal: any) => !summaryWindows.some((window) => window.planMealId === meal.id)
            )
          : []

      const appendedLockedWindows: FuelWindow[] = unmatchedLockedMeals.map((meal: any) => {
        const mealJson = meal.mealJson || {}
        const totals = mealJson.totals || {}
        const windowType = String(meal.windowType || '')
        const slotLabel = windowType.startsWith('DAILY_BASE:')
          ? windowType.split(':')[1]?.replace(/-/g, ' ')
          : windowType.toLowerCase().replace(/_/g, ' ')

        return {
          type: windowType,
          windowKey: windowType,
          label: slotLabel,
          startTime: meal.scheduledAt || undefined,
          targetCarbs: Number(totals.carbs || 0),
          targetProtein: Number(totals.protein || 0),
          targetKcal: Number(totals.kcal || 0),
          mealTitle: mealJson.title || '',
          meal: mealJson || null,
          planMealId: meal.id,
          planMealStatus: meal.status || null,
          planDate: planDateOf(meal),
          status: toWindowStatus(meal)
        }
      })

      const windows = [...baseWindows, ...appendedLockedWindows].sort(compareWindowsByTime)

      const workoutsFromRange = workoutsByDate.value[dateKey] || []
      const workoutsFromSummary = daySummary?.fuelingPlan?.workouts || []
      const workouts: DayWorkout[] = workoutsFromRange.length
        ? workoutsFromRange
        : workoutsFromSummary.map((workout: any, index: number) => ({
            id: String(workout.id || `${dateKey}-${index}`),
            title: String(workout.title || workout.type || t.value('horizon_legend_workout')),
            durationSec: workout.durationSec || workout.duration || null,
            tss: workout.tss || null,
            source: 'summary'
          }))

      const totalCarbsTarget =
        typeof daySummary?.targets?.carbs === 'number' && daySummary.targets.carbs > 0
          ? daySummary.targets.carbs
          : windows.reduce((sum, window) => sum + Number(window.targetCarbs || 0), 0)

      // A meal saved without a slot name can show in several windows; it is eaten once.
      const plannedMeals = new Map(
        windows.filter(hasAssignedMeal).map((window) => [window.planMealId, mealCarbs(window)])
      )
      const plannedCarbs = [...plannedMeals.values()].reduce((sum, carbs) => sum + carbs, 0)

      const hasWorkoutWindows = windows.some(
        (window) => isWorkoutWindow(window.type) && Number(window.targetCarbs || 0) > 0
      )

      // No meal can be planned any more for a window that is over, so it is not a gap to fill.
      const isPlannable = (window: FuelWindow) =>
        Number(window.targetCarbs || 0) > 0 && (window.status !== 'target' || !isWindowOver(window))
      const isUnplanned = (window: FuelWindow) => window.status === 'target' && isPlannable(window)

      // "Critical" stays limited to workout windows - those are the ones with a timing constraint.
      const criticalMissingCount = windows.filter(
        (window) => isWorkoutWindow(window.type) && isUnplanned(window)
      ).length

      // Completeness covers every window with a target. Rest days used to have no windows at all
      // and so counted as complete without a single meal planned.
      const missingCount = windows.filter(isUnplanned).length
      const plannableCount = windows.filter(isPlannable).length

      // A skipped meal is not eaten, and one meal can show in several windows.
      const titles = new Map(
        windows
          .filter((window) => hasAssignedMeal(window) && window.mealTitle)
          .map((window) => [window.planMealId, window.mealTitle])
      )
      const keyMeals = [...titles.values()].slice(0, 2)

      const syncLabel = (key: string) => (integrationStore.intervalsConnected ? t.value(key) : '')
      const trainingSourceLabel = workoutsFromRange.length
        ? workoutsFromRange.some((workout) => workout.syncStatus === 'SYNCED')
          ? syncLabel('source_intervals')
          : ''
        : workoutsFromSummary.length
          ? t.value('source_fallback')
          : hasWorkoutWindows
            ? syncLabel('source_missing')
            : t.value('source_rest')

      days.push({
        date: dateKey,
        workouts,
        trainingSourceLabel,
        windows,
        totalCarbs: Number(totalCarbsTarget || 0),
        plannedCarbs: Number(plannedCarbs || 0),
        state: getFuelState(daySummary, Number(totalCarbsTarget || 0), userStore.currentWeightKg),
        keyMeals,
        hasWorkoutWindows,
        criticalMissingCount,
        missingCount,
        plannableCount
      })

      current = addDays(current, 1)
    }

    return days
  })

  /**
   * Resolved from the current plan data rather than captured when the row is clicked. Holding a
   * snapshot meant a drawer opened before the plan finished loading stayed empty for good.
   */
  const activeDay = computed<PlanDay | null>(
    () => planDays.value.find((day) => day.date === activeDayDate.value) ?? null
  )

  const hasPlan = computed(() => planDays.value.some((day) => day.windows.length > 0))

  const weeklyStats = computed(() => {
    // A day counts as complete only if it had something to plan and everything got planned.
    const daysComplete = planDays.value.filter(
      (day) => day.plannableCount > 0 && day.missingCount === 0
    ).length
    const daysWithGaps = planDays.value.filter((day) => day.missingCount > 0).length
    const targetCarbs = Math.round(planDays.value.reduce((sum, day) => sum + day.totalCarbs, 0))
    const plannedCarbs = Math.round(planDays.value.reduce((sum, day) => sum + day.plannedCarbs, 0))

    return {
      daysComplete,
      daysWithGaps,
      targetCarbs,
      plannedCarbs
    }
  })

  const planSyncAgeLabel = computed(() => {
    // The windows shown here come from the summary snapshot, so its generation time is what "sync
    // age" means. plan.updatedAt moves every time a meal is locked, which made a week-old set of
    // windows report itself as freshly synced.
    const generatedAt = plan.value?.summaryJson?.generatedAt
    if (!generatedAt) return t.value('never')

    const generated = new Date(generatedAt)
    if (Number.isNaN(generated.getTime())) return t.value('unknown')

    const ageMinutes = Math.floor((Date.now() - generated.getTime()) / (60 * 1000))
    if (ageMinutes < 1) return t.value('just_now')
    if (ageMinutes < 60) return `${ageMinutes}m`
    const ageHours = Math.floor(ageMinutes / 60)
    if (ageHours < 24) return `${ageHours}h`
    return `${Math.floor(ageHours / 24)}d`
  })

  /** Warns when the snapshot is old enough that the training behind it has probably moved on. */
  const planSyncStale = computed(() => {
    const generatedAt = plan.value?.summaryJson?.generatedAt
    // Legacy plans predate generatedAt — don't force a stale warning for those.
    if (!generatedAt) return false

    const generated = new Date(generatedAt)
    if (Number.isNaN(generated.getTime())) return false
    return Date.now() - generated.getTime() > 24 * 60 * 60 * 1000
  })

  const drawerTitle = computed(() => {
    if (!activeDay.value) return t.value('day_details')
    return t.value('plan_details', {
      date: formatLocalizedDate(parseISO(activeDay.value.date), {
        weekday: 'short',
        month: 'short',
        day: 'numeric'
      })
    })
  })

  function stateLabel(state: number) {
    if (state >= 3) return t.value('state_performance')
    return t.value(state === 2 ? 'state_steady' : 'state_eco')
  }

  function pipClass(status: WindowStatus) {
    if (status === 'done') return 'size-4 border-success bg-success/10'
    if (status === 'skipped') return 'size-4 border-warning bg-warning/10'
    if (status === 'planned') return 'size-4 border-primary bg-primary/10'
    return 'size-4 border-accented bg-transparent'
  }

  function pipInnerClass(status: WindowStatus) {
    if (status === 'done') return 'bg-success'
    if (status === 'skipped') return 'bg-warning'
    if (status === 'planned') return 'bg-primary'
    return 'bg-transparent'
  }

  function statusBadgeColor(status: WindowStatus) {
    if (status === 'done') return 'success'
    if (status === 'skipped') return 'warning'
    if (status === 'planned') return 'primary'
    return 'neutral'
  }

  function statusLabel(status: WindowStatus) {
    if (status === 'done') return t.value('status_done')
    if (status === 'skipped') return t.value('status_skipped')
    if (status === 'planned') return t.value('status_planned')
    return t.value('status_target')
  }

  function formatWindowLabel(window: FuelWindow) {
    // A stored day can disagree with itself: the slot is the athlete's own word, the label a guess.
    if (window.type.startsWith('DAILY_BASE')) {
      const label = window.label?.startsWith('DAILY_BASE') ? undefined : window.label
      return windowName({ ...window, slotName: window.slotName || label })
    }
    const meals = window.slotName ? [window.slotName] : undefined
    return windowName({ ...window, meals }, { withWorkout: false })
  }

  function windowTooltip(window: FuelWindow) {
    const label = formatWindowLabel(window)
    const status = statusLabel(window.status)
    const meal = window.mealTitle ? ` • ${window.mealTitle}` : ''
    return `${label} • ${status} • ${window.targetCarbs} g${meal}`
  }

  function targetProgress(day: PlanDay) {
    if (!day.totalCarbs) return 0
    return Math.min(100, Math.round((day.plannedCarbs / day.totalCarbs) * 100))
  }

  function sumDurationSec(workouts: DayWorkout[]) {
    return workouts.reduce((sum, workout) => sum + Number(workout.durationSec || 0), 0)
  }

  function sumTss(workouts: DayWorkout[]) {
    return workouts.reduce((sum, workout) => sum + Number(workout.tss || 0), 0)
  }

  function windowKey(window: FuelWindow, index: number) {
    return `${window.type}:${window.label || ''}:${index}`
  }

  function hasMealDetails(window: FuelWindow) {
    return Boolean(
      window.meal &&
      ((Array.isArray(window.meal.ingredients) && window.meal.ingredients.length > 0) ||
        window.meal.reasoning ||
        window.meal.absorptionType ||
        Number(window.meal.prepMinutes || 0) > 0)
    )
  }

  function isMealExpanded(window: FuelWindow, index: number) {
    return expandedMealKeys.value.includes(windowKey(window, index))
  }

  function toggleMealDetails(window: FuelWindow, index: number) {
    const key = windowKey(window, index)
    if (expandedMealKeys.value.includes(key)) {
      expandedMealKeys.value = expandedMealKeys.value.filter((value) => value !== key)
      return
    }
    expandedMealKeys.value.push(key)
  }

  function openDayDrawer(day: PlanDay, window?: FuelWindow) {
    activeDayDate.value = day.date
    expandedMealKeys.value = []
    if (window) {
      const idx = day.windows.findIndex(
        (candidate) =>
          candidate.type === window.type &&
          String(candidate.label || '') === String(window.label || '') &&
          String(candidate.mealTitle || '') === String(window.mealTitle || '')
      )
      selectedWindowKey.value = windowKey(window, Math.max(idx, 0))
    } else {
      selectedWindowKey.value = ''
    }
    drawerOpen.value = true
  }

  function emitSuggestWindow(date: string, window: FuelWindow) {
    const day = planDays.value.find((candidate) => candidate.date === date)
    emit('suggest-window', {
      date: window.planDate || date,
      dateKey: window.planDate || date,
      planMealId: window.planMealId || null,
      planMealStatus: window.planMealStatus || null,
      mealTitle: window.mealTitle,
      mealSavedAt: window.meal?.savedAt ?? null,
      dayTargetCarbs: day?.totalCarbs || 0,
      dayPlannedCarbs: day?.plannedCarbs || 0,
      currentAssignedCarbs: hasAssignedMeal(window) ? mealCarbs(window) : 0,
      targetCarbs: window.targetCarbs,
      targetProtein: window.targetProtein,
      targetKcal: window.targetKcal,
      type: window.type,
      // Identity of this specific window; the type alone cannot address one of several.
      windowKey: window.windowKey || resolveWindowKey(window),
      plannedWorkoutIds: window.plannedWorkoutIds,
      slotName: window.slotName || window.label || ''
    })
  }

  function refresh() {
    fetchPlan()
  }

  async function updateMealStatus(window: FuelWindow, action: 'complete' | 'skip' | 'unlock') {
    if (!window.planMealId) return
    try {
      await $fetch<any, string & {}>(`/api/nutrition/plan/meals/${window.planMealId}`, {
        method: 'PATCH',
        body: {
          action,
          mealTitle: window.mealTitle || undefined,
          mealStatus: window.planMealStatus || undefined,
          mealSavedAt: window.meal?.savedAt ?? null
        }
      })
      emit('plan-changed')
      await fetchPlan()
      drawerOpen.value = false
    } catch (error: any) {
      console.error('Failed to update planned meal status:', error)
      // Another tab changed the meal: show what is there now.
      if ((error?.statusCode ?? error?.status) === 409) void fetchPlan()
      toast.add({
        title: t.value('meal_update_failed'),
        description: serverError(error) || t.value('please_try_again'),
        color: 'error'
      })
    }
  }

  onMounted(() => {
    watch(
      () => [props.startDate, props.endDate],
      () => {
        planLoaded.value = false
        fetchPlan()
      },
      { immediate: true }
    )
  })

  defineExpose({ refresh })
</script>
