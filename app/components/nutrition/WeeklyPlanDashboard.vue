<template>
  <UCard :ui="{ body: 'p-0 sm:p-0' }" class="overflow-hidden">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <div class="rounded-lg bg-primary-100 p-1.5 dark:bg-primary-900">
            <UIcon name="i-lucide-calendar-range" class="h-5 w-5 text-primary-500" />
          </div>
          <div>
            <div class="flex items-center gap-2">
              <h3 class="text-sm font-black uppercase tracking-tight leading-tight">
                {{ t('weekly_plan_title') }}
              </h3>
              <div class="flex items-center gap-1">
                <UButton
                  :aria-label="$t({ key: 'a11y_previous', ns: 'common' })"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  icon="i-lucide-chevron-left"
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
                  icon="i-lucide-chevron-right"
                  @click="
                    () => {
                      void emit('next-week')
                    }
                  "
                />
              </div>
            </div>
            <p class="text-[10px] font-bold text-gray-500 uppercase tracking-widest">
              {{ formatLocalizedDate(parseISO(startDate), { month: 'short', day: 'numeric' }) }} -
              {{ formatLocalizedDate(parseISO(endDate), { month: 'short', day: 'numeric' }) }}
            </p>
          </div>
        </div>

        <div class="flex flex-wrap gap-2">
          <UButton
            color="primary"
            variant="solid"
            size="xs"
            icon="i-lucide-sparkles"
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
            variant="soft"
            size="xs"
            icon="i-lucide-shopping-cart"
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
            icon="i-lucide-refresh-cw"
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
      class="grid grid-cols-2 gap-2 border-b border-gray-100 bg-gray-50/70 p-3 dark:border-gray-800 dark:bg-gray-900/40 sm:grid-cols-4"
    >
      <div
        class="rounded-lg border border-gray-200 bg-white p-2 dark:border-gray-800 dark:bg-gray-900"
      >
        <p class="text-[9px] font-black uppercase tracking-wider text-gray-500">
          {{ t('days_complete') }}
        </p>
        <p data-testid="plan-days-complete" class="text-lg font-black">
          {{ weeklyStats.daysComplete }}
        </p>
      </div>
      <div
        class="rounded-lg border border-gray-200 bg-white p-2 dark:border-gray-800 dark:bg-gray-900"
      >
        <p class="text-[9px] font-black uppercase tracking-wider text-gray-500">
          {{ t('days_gaps') }}
        </p>
        <p class="text-lg font-black text-warning-600">{{ weeklyStats.daysWithGaps }}</p>
      </div>
      <div
        class="rounded-lg border border-gray-200 bg-white p-2 dark:border-gray-800 dark:bg-gray-900"
      >
        <p class="text-[9px] font-black uppercase tracking-wider text-gray-500">
          {{ t('planned_target') }}
        </p>
        <p class="text-lg font-black">
          {{ weeklyStats.plannedCarbs }}g / {{ weeklyStats.targetCarbs }}g
        </p>
      </div>
      <div
        class="rounded-lg border border-gray-200 bg-white p-2 dark:border-gray-800 dark:bg-gray-900"
      >
        <p class="text-[9px] font-black uppercase tracking-wider text-gray-500">
          {{ t('sync_age') }}
        </p>
        <p
          data-testid="plan-sync-age"
          class="text-lg font-black"
          :class="planSyncStale ? 'text-warning-600' : ''"
        >
          {{ planSyncAgeLabel }}
        </p>
        <p v-if="planSyncStale" class="text-[9px] font-bold text-warning-600">
          {{ t('resync') }}
        </p>
      </div>
    </div>

    <div
      v-if="loadError"
      class="m-3 flex items-center justify-between gap-3 rounded-lg border border-error-200 bg-error-50 p-3 text-sm text-error-700 dark:border-error-800 dark:bg-error-900/20 dark:text-error-300"
    >
      <span>{{ t('week_load_error') }}</span>
      <UButton size="xs" color="error" variant="soft" icon="i-lucide-refresh-cw" @click="refresh">
        {{ $t({ key: 'retry', ns: 'common' }) }}
      </UButton>
    </div>

    <div class="overflow-x-auto">
      <table class="w-full border-collapse text-left">
        <thead>
          <tr class="border-b border-gray-100 bg-gray-50 dark:border-gray-800 dark:bg-gray-800/50">
            <th class="w-28 p-3 text-[10px] font-black uppercase tracking-widest text-gray-400">
              {{ t('col_day') }}
            </th>
            <th class="p-3 text-[10px] font-black uppercase tracking-widest text-gray-400">
              {{ t('col_training') }}
            </th>
            <th class="p-3 text-[10px] font-black uppercase tracking-widest text-gray-400">
              {{ t('col_fueling_plan') }}
            </th>
            <th
              class="w-44 p-3 text-right text-[10px] font-black uppercase tracking-widest text-gray-400"
            >
              {{ t('col_target') }}
            </th>
          </tr>
        </thead>
        <tbody class="divide-y divide-gray-100 dark:divide-gray-800">
          <tr
            v-for="day in planDays"
            :key="day.date"
            data-testid="plan-day-row"
            :data-date="day.date"
            :data-state="day.state"
            :data-total-carbs="day.totalCarbs"
            :data-loaded="planLoaded ? 'true' : 'false'"
            class="cursor-pointer transition-colors hover:bg-gray-50/50 dark:hover:bg-gray-800/30"
            @click="
              () => {
                void openDayDrawer(day)
              }
            "
          >
            <td class="p-3">
              <p class="text-[10px] font-black uppercase text-gray-400">
                {{ formatLocalizedDate(parseISO(day.date), { weekday: 'short' }) }}
              </p>
              <div class="mt-1 flex items-center gap-1.5">
                <p class="text-sm font-black tracking-tight">
                  {{ formatLocalizedDate(parseISO(day.date), { month: 'short', day: 'numeric' }) }}
                </p>
                <UBadge
                  :color="getStateColor(day.state)"
                  variant="soft"
                  size="xs"
                  class="font-black"
                >
                  {{ t('fuel_state_short', { state: day.state }) }}
                </UBadge>
              </div>
            </td>

            <td class="p-3">
              <div v-if="day.workouts.length" class="space-y-1">
                <div class="flex flex-wrap gap-1">
                  <UBadge
                    v-for="w in day.workouts"
                    :key="w.id"
                    color="neutral"
                    variant="subtle"
                    size="xs"
                    class="max-w-[180px] truncate font-bold"
                  >
                    {{ w.title }}
                  </UBadge>
                </div>
                <div
                  class="flex flex-wrap gap-2 text-[10px] font-bold uppercase tracking-wider text-gray-500"
                >
                  <span v-if="sumDurationSec(day.workouts) > 0"
                    >{{ Math.round(sumDurationSec(day.workouts) / 60) }}m</span
                  >
                  <span v-if="sumTss(day.workouts) > 0"
                    >{{ Math.round(sumTss(day.workouts)) }} TSS</span
                  >
                  <span>{{ day.trainingSourceLabel }}</span>
                </div>
              </div>
              <div
                v-else-if="day.hasWorkoutWindows"
                class="flex items-center gap-1.5 text-xs text-warning-600"
              >
                <UIcon name="i-lucide-alert-triangle" class="size-3" />
                <span>{{ t('no_workout_found') }}</span>
              </div>
              <div v-else class="flex items-center gap-1.5 text-xs text-gray-400 italic">
                <UIcon name="i-lucide-coffee" class="size-3" />
                <span>{{ t('rest_day') }}</span>
              </div>
            </td>

            <td class="p-3">
              <div class="space-y-2">
                <div class="flex flex-wrap items-center gap-1">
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
                    class="ml-1 font-black"
                  >
                    {{ t('critical_missing', { count: day.criticalMissingCount }) }}
                  </UBadge>
                </div>
                <div v-if="day.keyMeals.length" class="flex flex-wrap gap-1">
                  <UBadge
                    v-for="mealTitle in day.keyMeals"
                    :key="`${day.date}-${mealTitle}`"
                    color="primary"
                    variant="soft"
                    size="xs"
                    class="max-w-[170px] truncate"
                  >
                    {{ mealTitle }}
                  </UBadge>
                </div>
                <p v-else class="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                  {{ t('no_meals_selected') }}
                </p>
                <NutritionExcludedFoodWarning
                  v-if="day.windows.some((win) => win.meal?.namesExcludedFood)"
                />
              </div>
            </td>

            <td class="p-3 text-right">
              <p class="text-sm font-black text-gray-900 dark:text-white">
                {{ Math.round(day.totalCarbs) }}g
              </p>
              <p class="text-[9px] font-bold uppercase tracking-tighter text-gray-400">
                {{ t('grams_planned', { grams: Math.round(day.plannedCarbs) }) }}
              </p>
              <UProgress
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
  >
    <template #content>
      <div v-if="activeDay" class="space-y-4 p-4">
        <div class="flex items-center justify-between">
          <div>
            <p class="text-[10px] font-black uppercase tracking-widest text-gray-500">
              {{ t('fueling_script') }}
            </p>
            <p class="text-lg font-black">
              {{
                formatLocalizedDate(parseISO(activeDay.date), {
                  weekday: 'long',
                  month: 'short',
                  day: 'numeric'
                })
              }}
            </p>
          </div>
          <UBadge
            :color="getStateColor(activeDay.state)"
            variant="soft"
            size="sm"
            class="font-black"
          >
            {{ t('fuel_state_short', { state: activeDay.state }) }}
          </UBadge>
        </div>

        <div class="rounded-xl border border-gray-200 p-3 dark:border-gray-800">
          <p class="mb-2 text-[10px] font-black uppercase tracking-widest text-gray-500">
            {{ t('col_training') }}
          </p>
          <div v-if="activeDay.workouts.length" class="space-y-2">
            <div
              v-for="workout in activeDay.workouts"
              :key="workout.id"
              class="flex items-center justify-between rounded-lg bg-gray-50 px-3 py-2 dark:bg-gray-800/50"
            >
              <p class="max-w-[220px] truncate text-sm font-bold">{{ workout.title }}</p>
              <p class="text-xs text-gray-500">
                <span v-if="workout.durationSec">{{ Math.round(workout.durationSec / 60) }}m</span>
                <span v-if="workout.tss" class="ml-2">{{ Math.round(workout.tss) }} TSS</span>
              </p>
            </div>
          </div>
          <p v-else-if="activeDay.hasWorkoutWindows" class="text-sm text-warning-600">
            {{ t('no_workout_day') }}
          </p>
          <p v-else class="text-sm text-gray-500">{{ t('rest_baseline') }}</p>
        </div>

        <div class="rounded-xl border border-gray-200 p-3 dark:border-gray-800">
          <div class="mb-3 flex items-center justify-between">
            <p class="text-[10px] font-black uppercase tracking-widest text-gray-500">
              {{ t('windows_heading') }}
            </p>
            <UBadge
              v-if="activeDay.criticalMissingCount > 0"
              color="warning"
              variant="soft"
              size="xs"
            >
              {{ t('critical_missing', { count: activeDay.criticalMissingCount }) }}
            </UBadge>
          </div>

          <div class="space-y-2">
            <div
              v-for="(win, idx) in activeDay.windows"
              :key="`${activeDay.date}-${win.type}-${win.label || ''}-${idx}`"
              data-testid="plan-window-row"
              :data-window-key="win.windowKey || win.type"
              :data-window-kcal="win.targetKcal"
              :data-window-start="win.startTime || ''"
              :data-window-status="win.status"
              class="rounded-lg border border-gray-200 p-2 dark:border-gray-800"
              :class="{ 'ring-2 ring-primary-300': selectedWindowKey === windowKey(win, idx) }"
            >
              <div class="flex items-center justify-between gap-2">
                <div>
                  <p class="text-sm font-bold">
                    <span
                      v-if="formatWindowTime(win)"
                      data-testid="plan-window-time"
                      class="mr-2 tabular-nums text-gray-500"
                    >
                      {{ formatWindowTime(win) }}
                    </span>
                    {{ formatWindowLabel(win) }}
                  </p>
                  <p class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {{ win.targetCarbs }}g C / {{ win.targetProtein }}g P /
                    {{ win.targetKcal }} kcal
                  </p>
                </div>
                <UBadge :color="statusBadgeColor(win.status)" variant="soft" size="xs">
                  {{ statusLabel(win.status) }}
                </UBadge>
              </div>
              <div v-if="win.mealTitle" class="mt-1">
                <p class="text-xs text-gray-700 dark:text-gray-300">{{ win.mealTitle }}</p>
                <NutritionExcludedFoodWarning v-if="win.meal?.namesExcludedFood" />
                <UButton
                  v-if="hasMealDetails(win)"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  class="mt-1"
                  :icon="isMealExpanded(win, idx) ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
                  @click="
                    () => {
                      void toggleMealDetails(win, idx)
                    }
                  "
                >
                  {{ isMealExpanded(win, idx) ? t('hide_meal_details') : t('view_meal_details') }}
                </UButton>
                <div
                  v-if="hasMealDetails(win) && isMealExpanded(win, idx)"
                  class="mt-2 rounded-md border border-gray-200 bg-gray-50 p-2 dark:border-gray-800 dark:bg-gray-900/40"
                >
                  <div
                    class="grid grid-cols-3 gap-2 text-[10px] font-bold uppercase tracking-wider text-gray-500"
                  >
                    <span>{{
                      t('grams_carbs', { grams: Number(win.meal?.totals?.carbs || 0) })
                    }}</span>
                    <span>{{
                      t('grams_protein', { grams: Number(win.meal?.totals?.protein || 0) })
                    }}</span>
                    <span>{{ Number(win.meal?.totals?.kcal || 0) }} kcal</span>
                  </div>
                  <p
                    v-if="Number(win.meal?.prepMinutes || 0) > 0 || win.meal?.absorptionType"
                    class="mt-1 text-[10px] text-gray-500"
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
                    <p class="text-[10px] font-black uppercase tracking-widest text-gray-500">
                      {{ t('ingredients_heading') }}
                    </p>
                    <div class="mt-1 flex flex-wrap gap-1">
                      <UBadge
                        v-for="ingredient in win.meal.ingredients"
                        :key="`${ingredient.item}-${ingredient.quantity}-${ingredient.unit}`"
                        size="xs"
                        color="neutral"
                        variant="subtle"
                      >
                        {{ ingredient.quantity }}{{ ingredient.unit }} {{ ingredient.item }}
                      </UBadge>
                    </div>
                  </div>
                  <p v-if="win.meal?.reasoning" class="mt-2 text-[10px] italic text-gray-500">
                    {{ win.meal.reasoning }}
                  </p>
                </div>
                <div class="mt-2 flex flex-wrap gap-2">
                  <UButton
                    v-if="win.status === 'planned'"
                    size="xs"
                    color="success"
                    variant="soft"
                    icon="i-lucide-check"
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
                    color="warning"
                    variant="soft"
                    icon="i-lucide-skip-forward"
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
                    icon="i-lucide-refresh-cw"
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
                    icon="i-lucide-unlock"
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
              <div v-else class="mt-1 flex justify-end">
                <UButton
                  size="xs"
                  variant="ghost"
                  color="primary"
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
        </div>

        <div class="flex flex-wrap gap-2">
          <UButton
            size="sm"
            color="primary"
            icon="i-lucide-sparkles"
            @click="
              () => {
                void emit('generate-draft')
              }
            "
          >
            {{ t('regenerate_missing') }}
          </UButton>
          <UButton
            size="sm"
            color="neutral"
            variant="soft"
            icon="i-lucide-shopping-cart"
            @click="
              () => {
                void emit('open-grocery')
              }
            "
          >
            {{ t('grocery_list') }}
          </UButton>
          <UButton
            size="sm"
            color="neutral"
            variant="ghost"
            icon="i-lucide-external-link"
            :to="`/nutrition/${activeDay.date}`"
          >
            {{ t('open_day_planner') }}
          </UButton>
        </div>
      </div>
    </template>
  </USlideover>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { absorptionNoteKey } from '~/utils/nutrition-absorption'
  import { addDays, format, parseISO } from 'date-fns'
  import { mealMatchesWindowSession, resolveWindowKey } from '#shared/window-keys'
  import { normalizeWindowLabel } from '~/utils/nutrition-window-label'

  const { t } = useTranslate('nutrition')
  const { formatLocalizedDate } = useLocalizedDate()

  const toast = useToast()
  const userStore = useUserStore()

  interface DayWorkout {
    id: string
    title: string
    durationSec?: number | null
    tss?: number | null
    source?: string
  }

  type WindowStatus = 'target' | 'planned' | 'done' | 'skipped'

  interface FuelWindow {
    type: string
    windowKey?: string
    label?: string
    slotName?: string
    startTime?: string
    targetCarbs: number
    targetProtein: number
    targetKcal: number
    mealTitle: string
    meal?: any | null
    planMealId?: string | null
    planMealStatus?: string | null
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
    (e: 'generate-draft' | 'open-grocery' | 'prev-week' | 'next-week'): void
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

  // Key derivation is shared with the server (shared/window-keys); a drifted local copy here
  // once produced different keys for punctuated slot names and unlinked locked meals.
  function matchesMealToWindow(meal: any, window: any, dayWindows: any[]) {
    if (!meal || !window || !mealMatchesWindowSession(meal, window, dayWindows)) return false

    const key = resolveWindowKey(window)
    if (meal.windowType === key) return true

    // Meals locked before windows had stable keys stored the bare type; those belong to the first
    // window of that type on the day, not to every one of them.
    if (meal.windowType === window.type && key === `${window.type}#1`) return true
    if (window.type === 'DAILY_BASE' && meal.windowType === 'DAILY_BASE') return true

    return false
  }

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
    return format(parsed, 'HH:mm')
  }

  function toWindowStatus(meal: any): WindowStatus {
    if (!meal) return 'target'
    const status = String(meal.status || '').toUpperCase()
    if (status === 'SKIPPED') return 'skipped'
    if (status === 'DONE' || isLoggedMeal(meal)) return 'done'
    return 'planned'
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

  async function fetchPlan() {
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
            source: workout.source
          })
          return acc
        },
        {}
      )
      workoutsByDate.value = mappedWorkouts
    } catch (e) {
      console.error('Failed to fetch weekly nutrition dashboard data:', e)
      loadError.value = true
    } finally {
      loading.value = false
      planLoaded.value = true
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
        plan.value?.meals?.filter((meal: any) => toDateKey(meal.date) === dateKey) || []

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
          status: toWindowStatus(meal)
        }
      })

      const summaryWindowsRaw = daySummary?.fuelingPlan?.windows
      const summaryWindows: FuelWindow[] = Array.isArray(summaryWindowsRaw)
        ? summaryWindowsRaw.map((window: any) => {
            const matchingMeal = dayMeals.find((meal: any) =>
              matchesMealToWindow(meal, window, summaryWindowsRaw)
            )
            const mealJson = matchingMeal?.mealJson || {}
            const totals = mealJson.totals || {}
            return {
              type: window.type,
              windowKey: resolveWindowKey(window),
              label: window.label,
              slotName: window.slotName,
              startTime: window.startTime,
              targetCarbs: Number(window.targetCarbs ?? totals.carbs ?? 0),
              targetProtein: Number(window.targetProtein ?? totals.protein ?? 0),
              targetKcal: Number(window.targetKcal ?? totals.kcal ?? 0),
              mealTitle: mealJson.title || '',
              meal: mealJson || null,
              planMealId: matchingMeal?.id || null,
              planMealStatus: matchingMeal?.status || null,
              status: toWindowStatus(matchingMeal)
            }
          })
        : []

      const baseWindows = summaryWindows.length > 0 ? summaryWindows : fallbackWindows

      // Compared with the raw windows: only those carry the sessions they belong to, and a meal of
      // a removed session must not count as shown in the window that took over its key.
      const unmatchedLockedMeals =
        summaryWindows.length > 0
          ? dayMeals.filter(
              (meal: any) =>
                !summaryWindowsRaw.some((window: any) =>
                  matchesMealToWindow(meal, window, summaryWindowsRaw)
                )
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

      const plannedCarbs = windows
        .filter((window) => window.status === 'planned' || window.status === 'done')
        .reduce((sum, window) => sum + Number(window.targetCarbs || 0), 0)

      const hasWorkoutWindows = windows.some(
        (window) => isWorkoutWindow(window.type) && Number(window.targetCarbs || 0) > 0
      )

      const isUnplanned = (window: FuelWindow) =>
        (window.status === 'target' || window.status === 'skipped') &&
        Number(window.targetCarbs || 0) > 0

      // "Critical" stays limited to workout windows - those are the ones with a timing constraint.
      const criticalMissingCount = windows.filter(
        (window) => isWorkoutWindow(window.type) && isUnplanned(window)
      ).length

      // Completeness covers every window with a target. Rest days used to have no windows at all
      // and so counted as complete without a single meal planned.
      const missingCount = windows.filter(isUnplanned).length
      const plannableCount = windows.filter((window) => Number(window.targetCarbs || 0) > 0).length

      const keyMeals = windows
        .filter((window) => window.mealTitle)
        .map((window) => window.mealTitle)
        .slice(0, 2)

      const trainingSourceLabel = workoutsFromRange.length
        ? t.value('source_intervals')
        : workoutsFromSummary.length
          ? t.value('source_fallback')
          : hasWorkoutWindows
            ? t.value('source_missing')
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
      date: formatLocalizedDate(parseISO(activeDay.value.date), { month: 'short', day: 'numeric' })
    })
  })

  function getStateColor(state: number) {
    if (state >= 3) return 'error'
    if (state === 2) return 'warning'
    return 'primary'
  }

  function pipClass(status: WindowStatus) {
    if (status === 'done') return 'size-4 border-success-600 bg-success-100 dark:bg-success-900/30'
    if (status === 'skipped')
      return 'size-4 border-warning-600 bg-warning-100 dark:bg-warning-900/30'
    if (status === 'planned')
      return 'size-4 border-primary-600 bg-primary-100 dark:bg-primary-900/40'
    return 'size-4 border-gray-300 bg-transparent dark:border-gray-600'
  }

  function pipInnerClass(status: WindowStatus) {
    if (status === 'done') return 'bg-success-600'
    if (status === 'skipped') return 'bg-warning-600'
    if (status === 'planned') return 'bg-primary-600'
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
    return normalizeWindowLabel(window)
  }

  function windowTooltip(window: FuelWindow) {
    const label = formatWindowLabel(window)
    const status = statusLabel(window.status)
    const meal = window.mealTitle ? ` • ${window.mealTitle}` : ''
    return `${label} • ${status} • ${window.targetCarbs}g${meal}`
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
    emit('suggest-window', {
      date,
      dateKey: date,
      targetCarbs: window.targetCarbs,
      targetProtein: window.targetProtein,
      targetKcal: window.targetKcal,
      type: window.type,
      // Identity of this specific window; the type alone cannot address one of several.
      windowKey: window.windowKey || resolveWindowKey(window),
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
        body: { action }
      })
      await fetchPlan()
      drawerOpen.value = false
    } catch (error: any) {
      console.error('Failed to update planned meal status:', error)
      toast.add({
        title: t.value('meal_update_failed'),
        description: error?.data?.message || t.value('please_try_again'),
        color: 'error'
      })
    }
  }

  watch(
    () => [props.startDate, props.endDate],
    () => {
      fetchPlan()
    },
    { immediate: true }
  )

  defineExpose({ refresh })
</script>
