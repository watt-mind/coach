<template>
  <div class="space-y-4">
    <div class="flex justify-end">
      <UButton
        size="sm"
        variant="outline"
        color="neutral"
        icon="i-ph-shopping-cart-bold"
        @click="$emit('export-grocery')"
      >
        {{ t('export_grocery') }}
      </UButton>
    </div>

    <div v-if="!windows.length" class="py-12 text-center text-muted">
      <UIcon name="i-ph-calendar-x-bold" class="size-8 mx-auto mb-2 opacity-20" />
      <p class="text-sm">{{ t('upcoming_empty') }}</p>
    </div>

    <div v-for="day in groupedDays" :key="day.dateKey" class="space-y-2">
      <h3 class="text-sm font-semibold text-highlighted">{{ formatDay(day.dateKey) }}</h3>

      <div class="divide-y divide-default sm:hidden">
        <div
          v-for="window in day.windows"
          :id="`window-mobile-${window.dateKey}-${window.type}-${startTimeKey(window.startTime)}`"
          :key="`mobile-${window.dateKey}-${window.type}-${window.startTime}`"
          class="space-y-1 py-3"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0 space-y-1">
              <div class="flex items-center gap-1.5">
                <span class="text-xs font-semibold text-default">
                  {{ formatTime(window.startTime) }}
                </span>
                <span class="text-2xs text-muted">•</span>
                <span class="text-xs font-semibold text-highlighted">
                  {{ windowName(window, { withWorkout: false }) }}
                </span>
              </div>
              <div class="flex items-center gap-3 text-xs font-semibold">
                <span class="text-primary">
                  {{
                    t('grams_carbs', {
                      grams: formatGrams(
                        window.isLocked ? window.lockedMeal.totals.carbs : window.targetCarbs
                      )
                    })
                  }}
                </span>
                <span class="text-toned">
                  {{
                    t('grams_prot', {
                      grams: formatGrams(
                        window.isLocked ? window.lockedMeal.totals.protein : window.targetProtein
                      )
                    })
                  }}
                </span>
              </div>
              <p v-if="window.workoutTitle" class="text-2xs font-medium text-muted truncate">
                {{ window.workoutTitle }}
              </p>
              <p v-else-if="window.lockedMeal" class="text-2xs font-semibold text-success truncate">
                {{ window.lockedMeal.title }}
              </p>
              <NutritionExcludedFoodWarning v-if="window.lockedMeal?.namesExcludedFood" />
            </div>
            <UButton
              v-if="canSuggest(window)"
              :aria-label="
                window.isLocked
                  ? $t({ key: 'a11y_edit', ns: 'common' })
                  : $t({ key: 'a11y_suggest', ns: 'common' })
              "
              size="xs"
              color="neutral"
              variant="ghost"
              :icon="window.isLocked ? 'i-ph-pencil-simple-bold' : 'i-ph-sparkle-bold'"
              @click="
                () => {
                  void emitSuggestion(day, window)
                }
              "
            />
          </div>

          <p
            v-if="window.isLocked && hasLockedAdvice(window)"
            class="text-xs text-toned leading-relaxed"
          >
            {{ formatLockedAdvice(window) }}
          </p>
          <p v-else class="text-xs text-toned leading-relaxed">
            {{ window.advice }}
          </p>
        </div>

        <div class="py-3">
          <div class="text-xs font-medium text-muted">
            {{ t('daily_total') }}
          </div>
          <div class="mt-1 flex items-center gap-2">
            <span class="text-xs font-semibold text-primary">{{
              t('grams_carbs', { grams: formatGrams(day.totalCarbs) })
            }}</span>
            <span class="text-2xs text-muted">•</span>
            <span class="text-xs font-semibold text-default">{{
              t('grams_protein', { grams: formatGrams(day.totalProtein) })
            }}</span>
          </div>
          <div class="mt-1 text-2xs text-muted">
            {{ t('n_windows', { count: day.windows.length }) }} •
            {{ t('grams_planned', { grams: formatGrams(day.plannedCarbs) }) }} •
            {{
              t('grams_remaining', {
                grams: formatGrams(Math.max(0, day.totalCarbs - day.plannedCarbs))
              })
            }}
          </div>
        </div>
      </div>

      <div class="hidden overflow-x-auto sm:block">
        <table class="min-w-full divide-y divide-default">
          <thead class="bg-muted">
            <tr>
              <th scope="col" class="px-4 py-3 text-left text-xs font-medium text-muted">
                {{ t('col_time') }}
              </th>
              <th scope="col" class="px-4 py-3 text-left text-xs font-medium text-muted">
                {{ t('col_window') }}
              </th>
              <th
                scope="col"
                class="px-4 py-3 text-left text-xs font-medium text-muted text-center"
              >
                {{ t('col_target') }}
              </th>
              <th scope="col" class="px-4 py-3 text-left text-xs font-medium text-muted">
                {{ t('col_advice') }}
              </th>
              <th scope="col" class="px-4 py-3 text-right">
                <span class="sr-only">{{ $t({ key: 'actions', ns: 'a11y' }) }}</span>
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-default">
            <tr
              v-for="window in day.windows"
              :id="`window-${window.dateKey}-${window.type}-${startTimeKey(window.startTime)}`"
              :key="`${window.dateKey}-${window.type}-${window.startTime}`"
              class="group hover:bg-muted transition-colors"
            >
              <td class="px-4 py-4 whitespace-nowrap">
                <span class="text-xs font-semibold text-highlighted">{{
                  formatTime(window.startTime)
                }}</span>
              </td>
              <td class="px-4 py-4">
                <div class="flex flex-col gap-1">
                  <div class="flex items-center gap-1.5">
                    <span class="text-xs font-semibold text-highlighted">
                      {{ windowName(window, { withWorkout: false }) }}
                    </span>
                    <UBadge
                      v-if="window.isLocked"
                      size="xs"
                      color="success"
                      variant="subtle"
                      class="text-2xs px-1 py-0"
                      icon="i-ph-lock-simple-bold"
                      >{{ t('badge_locked') }}</UBadge
                    >
                    <UBadge
                      v-else-if="window.isSynthetic"
                      size="xs"
                      color="neutral"
                      variant="subtle"
                      class="text-2xs px-1 py-0"
                      >{{ t('col_target') }}</UBadge
                    >
                  </div>
                  <span
                    v-if="window.workoutTitle"
                    class="text-2xs font-medium text-muted truncate max-w-[120px]"
                  >
                    {{ window.workoutTitle }}
                  </span>
                  <span
                    v-else-if="window.lockedMeal"
                    class="text-2xs font-semibold text-success truncate max-w-[120px]"
                  >
                    {{ window.lockedMeal.title }}
                  </span>
                  <NutritionExcludedFoodWarning v-if="window.lockedMeal?.namesExcludedFood" />
                </div>
              </td>
              <td class="px-4 py-4">
                <div class="mx-auto grid w-[168px] grid-cols-[72px_24px_72px] items-center">
                  <div class="flex flex-col items-end">
                    <span
                      class="text-xs font-semibold"
                      :class="window.isLocked ? 'text-success' : 'text-default'"
                      >{{
                        formatNumber(
                          window.isLocked ? window.lockedMeal.totals.carbs : window.targetCarbs,
                          1,
                          { trimZeros: true }
                        )
                      }}
                      g</span
                    >
                    <span class="text-2xs text-muted font-medium">{{
                      t('history_table_carbs')
                    }}</span>
                  </div>
                  <div class="mx-auto h-4 w-px bg-accented" />
                  <div class="flex flex-col items-start">
                    <span class="text-xs font-semibold text-default"
                      >{{
                        formatNumber(
                          window.isLocked ? window.lockedMeal.totals.protein : window.targetProtein,
                          1,
                          { trimZeros: true }
                        )
                      }}
                      g</span
                    >
                    <span class="text-2xs text-muted font-medium">{{ t('word_prot') }}</span>
                  </div>
                </div>
              </td>
              <td class="px-4 py-4">
                <p
                  v-if="window.isLocked && hasLockedAdvice(window)"
                  class="text-xs text-toned leading-relaxed max-w-xs font-medium"
                >
                  {{ formatLockedAdvice(window) }}
                </p>
                <p v-else class="text-xs text-toned leading-relaxed max-w-xs">
                  {{ window.advice }}
                </p>
              </td>
              <td class="px-4 py-4 text-right">
                <UButton
                  v-if="canSuggest(window)"
                  :aria-label="
                    window.isLocked
                      ? $t({ key: 'a11y_edit', ns: 'common' })
                      : $t({ key: 'a11y_suggest', ns: 'common' })
                  "
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  :icon="window.isLocked ? 'i-ph-pencil-simple-bold' : 'i-ph-sparkle-bold'"
                  @click="
                    () => {
                      void emitSuggestion(day, window)
                    }
                  "
                />
              </td>
            </tr>
            <tr class="bg-muted">
              <td class="px-4 py-3 text-xs font-medium text-muted" colspan="2">
                {{ t('daily_total') }}
              </td>
              <td class="px-4 py-3">
                <div class="mx-auto grid w-[168px] grid-cols-[72px_24px_72px] items-center">
                  <span class="text-right text-xs font-semibold text-primary">{{
                    t('grams_carbs', { grams: formatGrams(day.totalCarbs) })
                  }}</span>
                  <span class="text-center text-2xs text-muted">•</span>
                  <span class="text-left text-xs font-semibold text-default">{{
                    t('grams_protein', { grams: formatGrams(day.totalProtein) })
                  }}</span>
                </div>
              </td>
              <td class="px-4 py-3 text-2xs text-muted">
                <div class="flex flex-col gap-0.5">
                  <span>{{ t('n_windows', { count: day.windows.length }) }}</span>
                  <span class="text-xs">
                    {{ t('grams_planned', { grams: formatGrams(day.plannedCarbs) }) }} •
                    {{
                      t('grams_remaining', {
                        grams: formatGrams(Math.max(0, day.totalCarbs - day.plannedCarbs))
                      })
                    }}
                  </span>
                </div>
              </td>
              <td class="px-4 py-3" />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { absorptionNoteKey } from '~/utils/nutrition-absorption'
  import { parseISO } from 'date-fns'
  import { resolveWindowKey, windowWorkoutIds } from '#shared/window-keys'

  const { t } = useTranslate('nutrition')
  const { formatLocalizedDate } = useLocalizedDate()
  const { windowName } = useFuelingWindowName()
  const { formatDate } = useFormat()

  const props = defineProps<{
    windows: any[]
    /** Figures of the whole day, also of its windows that are over. */
    dayTotals?: Array<{
      dateKey: string
      totalCarbs: number
      totalProtein: number
      plannedCarbs: number
      plannedProtein: number
    }>
  }>()

  const emit = defineEmits(['export-grocery', 'suggest'])

  const groupedDays = computed(() => {
    const groups = new Map<
      string,
      {
        dateKey: string
        windows: any[]
        totalCarbs: number
        totalProtein: number
        plannedCarbs: number
        plannedProtein: number
      }
    >()

    for (const window of props.windows) {
      const dateKey =
        window.eatingDateKey || window.dateKey || formatDate(window.startTime, 'yyyy-MM-dd')
      const existing = groups.get(dateKey)

      if (!existing) {
        groups.set(dateKey, {
          dateKey,
          windows: [window],
          totalCarbs: Number(window.targetCarbs || 0),
          totalProtein: Number(window.targetProtein || 0),
          plannedCarbs: Number(window.isLocked ? window.lockedMeal?.totals?.carbs || 0 : 0),
          plannedProtein: Number(window.isLocked ? window.lockedMeal?.totals?.protein || 0 : 0)
        })
        continue
      }

      existing.windows.push(window)
      existing.totalCarbs += Number(window.targetCarbs || 0)
      existing.totalProtein += Number(window.targetProtein || 0)
      if (window.isLocked) {
        existing.plannedCarbs += Number(window.lockedMeal?.totals?.carbs || 0)
        existing.plannedProtein += Number(window.lockedMeal?.totals?.protein || 0)
      }
    }

    return Array.from(groups.values(), (group) => ({
      ...group,
      ...props.dayTotals?.find((day) => day.dateKey === group.dateKey)
    }))
  })

  /** A window for drinking only has no meal to suggest. */
  function canSuggest(window: any) {
    return window.isLocked || Number(window.targetCarbs) > 0 || Number(window.targetProtein) > 0
  }

  function formatGrams(value: number) {
    return formatNumber(value, 1, { trimZeros: true })
  }

  function formatTime(dateStr: string) {
    return formatDate(dateStr, 'HH:mm')
  }

  function formatDay(dateStr: string) {
    return formatLocalizedDate(parseISO(dateStr), {
      weekday: 'short',
      month: 'short',
      day: 'numeric'
    })
  }

  function startTimeKey(value: string) {
    const parsed = parseISO(value)
    if (Number.isNaN(parsed.getTime())) return value
    return parsed.toISOString()
  }

  function formatLockedAdvice(window: any) {
    const parts: string[] = []
    const absorptionType = String(window.lockedMeal?.absorptionType || '').trim()
    const prepMinutes = Number(window.lockedMeal?.prepMinutes || 0)

    if (absorptionType) parts.push(t.value(absorptionNoteKey(absorptionType)))
    if (prepMinutes > 0) parts.push(t.value('prep_minutes', { minutes: prepMinutes }))

    return parts.join(' • ')
  }

  function hasLockedAdvice(window: any) {
    return formatLockedAdvice(window).length > 0
  }

  function buildWindowAssignments(day: any, selectedWindow: any) {
    const selectedKey = startTimeKey(selectedWindow.startTime)
    const overlappingWindows = day.windows.filter(
      (window: any) =>
        window === selectedWindow ||
        // A meal chosen for another window at this time stays.
        (startTimeKey(window.startTime) === selectedKey &&
          !window.isLocked &&
          window.dateKey === selectedWindow.dateKey)
    )
    const windowsToAssign = overlappingWindows.length > 1 ? overlappingWindows : [selectedWindow]
    return windowsToAssign.map((window: any) => ({
      windowType: window.type,
      // Identity of this exact window. Without it a day with two pre-workout windows collapses
      // both onto one planned meal.
      windowKey: resolveWindowKey(window),
      slotName: window.slotName || window.label || '',
      label: window.label,
      targetCarbs: Number(window.targetCarbs || 0),
      targetProtein: Number(window.targetProtein || 0),
      targetKcal: Number(window.targetKcal || 0),
      plannedWorkoutIds: windowWorkoutIds(window),
      seenMeals: window.planMealId
        ? [
            {
              id: window.planMealId,
              title: window.lockedMeal?.title,
              status: window.planMealStatus,
              savedAt: window.lockedMeal?.savedAt ?? null
            }
          ]
        : []
    }))
  }

  function emitSuggestion(day: any, window: any) {
    const windowAssignments = buildWindowAssignments(day, window)
    const mergedTargets = windowAssignments.reduce(
      (sum: any, assignment: any) => ({
        carbs: sum.carbs + Number(assignment.targetCarbs || 0),
        protein: sum.protein + Number(assignment.targetProtein || 0),
        kcal: sum.kcal + Number(assignment.targetKcal || 0)
      }),
      { carbs: 0, protein: 0, kcal: 0 }
    )
    const currentlyAssignedCarbs = day.windows
      .filter(
        (candidate: any) =>
          // Keys are unique within the day a window is planned with
          candidate.dateKey === window.dateKey &&
          windowAssignments.some(
            (assignment: any) => assignment.windowKey === resolveWindowKey(candidate)
          )
      )
      .reduce((sum: number, candidate: any) => {
        return sum + Number(candidate.isLocked ? candidate.lockedMeal?.totals?.carbs || 0 : 0)
      }, 0)

    emit('suggest', {
      ...window,
      dateKey: window.dateKey || day.dateKey,
      targetCarbs: mergedTargets.carbs || Number(window.targetCarbs || 0),
      targetProtein: mergedTargets.protein || Number(window.targetProtein || 0),
      targetKcal: mergedTargets.kcal || Number(window.targetKcal || 0),
      windowAssignments,
      dayTargetCarbs: day.totalCarbs,
      dayPlannedCarbs: day.plannedCarbs,
      currentAssignedCarbs: currentlyAssignedCarbs
    })
  }
</script>
