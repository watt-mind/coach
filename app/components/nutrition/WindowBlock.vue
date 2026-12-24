<template>
  <div v-bind="attrs" class="group/window relative pb-6 pl-9 last:pb-0">
    <span
      class="absolute bottom-0 left-[11px] top-6 w-px bg-accented group-last/window:hidden"
      aria-hidden="true"
    />
    <span
      class="absolute left-0 top-0 flex size-6 items-center justify-center rounded-full border"
      :class="markerClass"
      aria-hidden="true"
    >
      <UIcon :name="isDone ? 'i-ph-check-bold' : windowIcon" class="size-3.5" />
    </span>

    <div class="space-y-3">
      <div class="flex items-start gap-2">
        <div class="min-w-0 flex-1">
          <h3 class="text-sm font-semibold text-highlighted">{{ title }}</h3>
          <p class="text-sm tabular-nums text-muted">
            {{ untimed ? statusText : `${timeRange} · ${statusText}` }}
          </p>
        </div>

        <component
          :is="targetCarbs > 0 ? 'button' : 'div'"
          v-if="carbsPlanned > 0 || carbsLogged > 0"
          :type="targetCarbs > 0 ? 'button' : undefined"
          class="shrink-0 rounded-md text-right focus-visible:outline-2 focus-visible:outline-primary"
          :title="targetCarbs > 0 ? t('explain_carb_target') : undefined"
          @click="showCarbExplainModal = targetCarbs > 0"
        >
          <span class="block text-sm tabular-nums text-muted">
            <template v-if="hasLogged">
              <span class="font-semibold text-highlighted">{{ Math.round(carbsLogged) }}</span>
              {{ carbsPlanned > 0 ? `/ ${Math.round(carbsPlanned)} g` : 'g' }}
            </template>
            <span v-else class="font-semibold text-default">{{ Math.round(carbsPlanned) }} g</span>
          </span>
          <span class="block text-xs text-muted">{{ t('tab_carbs') }}</span>
        </component>

        <div v-if="!isLocked" class="-mt-1 flex shrink-0">
          <UButton
            :aria-label="$t({ key: 'a11y_add', ns: 'common' })"
            icon="i-ph-plus-bold"
            variant="ghost"
            color="neutral"
            size="sm"
            @click="emit('add', { type, meals })"
          />
          <UButton
            v-if="!compact"
            :aria-label="$t({ key: 'a11y_suggest', ns: 'common' })"
            icon="i-ph-sparkle-bold"
            variant="ghost"
            color="neutral"
            size="sm"
            @click="emit('addAi', { type, meals })"
          />
        </div>
      </div>

      <template v-if="!compact">
        <p
          v-if="targetProtein > 0 || (chartSettings.showSupplements && supplements?.length)"
          class="flex flex-wrap items-center gap-2 text-sm text-muted"
        >
          <span v-if="targetProtein > 0">
            {{ t('target_protein', { grams: formatMacro(targetProtein) }) }}
          </span>
          <template v-if="chartSettings.showSupplements">
            <UTooltip v-for="supp in supplements" :key="supp" :text="supp">
              <UIcon
                :name="getSupplementIcon(supp)"
                class="size-4 shrink-0"
                tabindex="0"
                role="img"
                aria-hidden="false"
                :aria-label="supp"
              />
            </UTooltip>
          </template>
        </p>

        <div v-if="showIntraScript" class="text-sm text-default">
          <p>
            <span class="font-medium">
              {{ t('carbs_per_hour', { grams: Math.round(targetCarbs / windowHours) }) }}
            </span>
            <span class="text-muted">({{ getGelCountLabel(targetCarbs) }})</span>
          </p>
          <p v-if="strategyLabel" class="text-muted">{{ strategyLabel }}</p>
          <div v-for="item in intraScriptItems" :key="item.time" class="mt-2 flex items-center">
            <UCheckbox :label="item.label" color="primary" />
            <span class="ml-auto text-sm tabular-nums text-muted">{{ item.time }}</span>
          </div>
        </div>

        <p v-if="showHydration" class="text-sm tabular-nums text-muted">
          {{ t('fluid_target') }}: {{ (targetFluid || 0) / 1000 }} L · {{ t('sodium_target') }}:
          {{ targetSodium || 0 }} mg
        </p>

        <p v-if="showSuggestion" class="max-w-prose text-sm text-toned">
          {{ t('coach_suggests') }}: {{ recommendationText }}
        </p>
      </template>

      <div v-if="mealGroupedItems.length > 0" class="space-y-3">
        <div v-for="group in mealGroupedItems" :key="group.meal">
          <h4 v-if="mealGroupedItems.length > 1" class="text-xs font-medium text-muted">
            {{ mealHeading(group) }}
          </h4>
          <component
            :is="isLocked ? 'div' : 'button'"
            v-for="(item, idx) in group.items"
            :key="item.id || `${group.meal}-item-${idx}`"
            :type="isLocked ? undefined : 'button'"
            class="flex w-full items-baseline justify-between gap-3 rounded-md py-1.5 text-left focus-visible:outline-2 focus-visible:outline-primary"
            @click="handleItemEdit(item)"
          >
            <span class="min-w-0">
              <span class="block truncate text-sm font-medium text-default">
                {{ item.name || item.product_name }}
              </span>
              <span class="block text-xs tabular-nums text-muted">{{ itemDetails(item) }}</span>
            </span>
            <span class="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted">
              {{
                t('item_macros', {
                  carbs: formatMacro(item.carbs),
                  protein: formatMacro(item.protein)
                })
              }}
            </span>
          </component>
        </div>
      </div>
    </div>
  </div>

  <UModal
    v-model:open="showCarbExplainModal"
    :ui="{
      content: 'sm:max-w-md z-[9999]',
      overlay: 'z-[9998]'
    }"
    :title="t('carb_details_title')"
    :description="t('carb_details_desc')"
  >
    <template #content>
      <div class="p-6 space-y-5">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <UIcon name="i-ph-bread-bold" class="w-5 h-5 text-primary" />
            <h3 class="text-base font-semibold text-highlighted">
              {{ t('carb_breakdown') }}
            </h3>
          </div>
          <span class="text-lg font-semibold text-warning"> {{ Math.round(targetCarbs) }}g </span>
        </div>

        <div class="bg-muted p-4 rounded-xl border border-default space-y-2">
          <div class="flex items-center justify-between text-sm">
            <span class="text-muted">{{ t('window_target') }}</span>
            <span class="font-semibold text-highlighted">{{ Math.round(targetCarbs) }}g</span>
          </div>
          <div class="flex items-center justify-between text-sm">
            <span class="text-muted">{{ t('logged_window') }}</span>
            <span class="font-semibold text-highlighted">{{ Math.round(carbsLogged) }}g</span>
          </div>
          <div class="flex items-center justify-between text-sm">
            <span class="text-muted">{{ t('remaining_window') }}</span>
            <span class="font-semibold text-highlighted"
              >{{ Math.round(windowRemainingCarbs) }}g</span
            >
          </div>
          <div class="flex items-center justify-between text-sm">
            <span class="text-muted">{{ t('status_label') }}</span>
            <span
              class="font-semibold text-xs"
              :class="
                compliance === 'HIT'
                  ? 'text-success'
                  : compliance === 'PARTIAL'
                    ? 'text-warning'
                    : 'text-muted'
              "
            >
              {{ t(`compliance_${compliance}`) }}
            </span>
          </div>
        </div>

        <div v-if="type === 'INTRA_WORKOUT'" class="bg-muted p-4 rounded-xl">
          <p class="text-xs font-semibold text-primary mb-1">
            {{ t('why_number') }}
          </p>
          <p class="text-sm text-primary leading-relaxed">
            {{ t('why_number_desc') }}
          </p>
        </div>

        <div class="bg-muted p-4 rounded-xl border border-default">
          <p class="text-xs font-medium text-muted mb-1">
            {{ t('important') }}
          </p>
          <p class="text-sm text-default leading-relaxed">
            {{ t('important_desc') }}
          </p>
        </div>

        <UButton
          block
          color="neutral"
          variant="outline"
          @click="
            () => {
              showCarbExplainModal = false
            }
          "
        >
          {{ $t({ key: 'a11y_close', ns: 'common' }) }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { computed, ref, useAttrs } from 'vue'
  import { fuelingSuggestionKey } from '~/utils/nutrition-suggestions'
  import { groupWindowItemsByMeal } from '~/utils/nutrition-meal-groups'
  import { loggedCarbs, loggedItems, plannedCarbs } from '~/utils/nutrition-timeline'

  const { t } = useTranslate('nutrition')

  defineOptions({
    inheritAttrs: false
  })

  const attrs = useAttrs()

  const props = defineProps<{
    type: string
    title: string
    startTime: Date | string
    /** The workout has no start time yet, so the times are assumed and not shown. */
    untimed?: boolean
    endTime: Date | string
    targetCarbs: number
    targetProtein: number
    targetFat: number
    targetFluid?: number
    targetSodium?: number
    items: any[]
    supplements?: string[]
    meals?: string[]
    isLocked?: boolean
    /** Name, time, amount and what was logged; the day page shows the rest. */
    compact?: boolean
    fuelState?: number
    settings?: any
    /**
     * The athlete's dietary constraints, so the fallback suggestion cannot name a food they told
     * us they cannot eat. Optional: when absent, the suggestion stays generic rather than guessing.
     */
    dietaryConstraints?: {
      dietaryProfile?: string[]
      foodAllergies?: string[]
      foodIntolerances?: string[]
      lifestyleExclusions?: string[]
    } | null
  }>()

  const chartSettings = computed(() => ({
    hideHydration: false,
    hidePastSuggestions: true,
    showSupplements: true,
    ...props.settings
  }))

  const logged = computed(() => loggedItems(props.items))
  const hasLogged = computed(() => logged.value.length > 0)
  const mealGroupedItems = computed(() =>
    groupWindowItemsByMeal(logged.value, props.meals || []).filter((group) => group.items.length)
  )

  // The four stored buckets have translated names; slots named by the athlete stay as written.
  const mealHeading = (group: { meal: string; label: string }) =>
    ['breakfast', 'lunch', 'dinner', 'snacks'].includes(group.meal)
      ? t.value(`meal_${group.meal}`)
      : group.label

  const isPastWindow = computed(() => {
    const now = new Date()
    const twoHoursAgo = new Date(now.getTime() - 120 * 60 * 1000)
    return end.value < twoHoursAgo
  })

  const emit = defineEmits(['add', 'addAi', 'edit'])

  function formatMacro(val: number | string | undefined) {
    if (val === undefined || val === null) return 0
    const num = typeof val === 'string' ? parseFloat(val) : val
    if (isNaN(num)) return 0
    return Math.round(num * 10) / 10
  }

  function formatKcal(val: number | string | undefined) {
    if (val === undefined || val === null) return 0
    const num = typeof val === 'string' ? parseFloat(val) : val
    if (isNaN(num)) return 0
    return Math.round(num)
  }

  const start = computed(() => new Date(props.startTime))
  const end = computed(() => new Date(props.endTime))
  const showCarbExplainModal = ref(false)
  const carbsLogged = computed(() => loggedCarbs(props))
  const carbsPlanned = computed(() => plannedCarbs(props))
  const windowRemainingCarbs = computed(() => Math.max(0, props.targetCarbs - carbsLogged.value))
  const windowHours = computed(
    () => Math.abs(end.value.getTime() - start.value.getTime()) / 3600000 || 1
  )

  const showSuggestions = computed(
    () =>
      compliance.value !== 'HIT' && !(chartSettings.value.hidePastSuggestions && isPastWindow.value)
  )
  const showHydration = computed(
    () =>
      !chartSettings.value.hideHydration &&
      props.type === 'INTRA_WORKOUT' &&
      !!(props.targetFluid || props.targetSodium)
  )
  const showIntraScript = computed(
    () => props.type === 'INTRA_WORKOUT' && props.targetCarbs > 0 && showSuggestions.value
  )
  const showSuggestion = computed(
    () =>
      !hasLogged.value && !props.isLocked && props.type !== 'DAILY_BASE' && showSuggestions.value
  )

  const strategyLabel = computed(() => {
    if (props.type !== 'INTRA_WORKOUT') return null
    if (props.fuelState === 3) return t.value('gut_training_active')
    if (props.fuelState === 2) return t.value('steady_fueling')
    if (props.fuelState === 1) return t.value('low_intensity')
    // Fallback based on carbs if prop not passed
    if (props.targetCarbs >= 80) return t.value('gut_training_active')
    return null
  })

  const intraScriptItems = computed(() => {
    if (props.type !== 'INTRA_WORKOUT' || props.targetCarbs <= 0) return []

    const items = []
    const totalCarbs = props.targetCarbs
    const durationMs = Math.abs(end.value.getTime() - start.value.getTime())
    const durationHours = durationMs / 3600000

    // Heuristic: If we have a target >= 80g (Gut Training), we use the requested script pattern
    if (totalCarbs >= 80 && durationHours >= 1.5) {
      items.push({ time: '0:45', label: t.value('gel_30') })
      items.push({ time: '1:30', label: t.value('mix_60') })
    } else if (totalCarbs >= 60 && durationHours >= 1) {
      items.push({ time: '0:30', label: t.value('gel_30') })
      items.push({ time: '1:00', label: t.value('gel_30') })
    } else if (totalCarbs >= 30) {
      items.push({ time: '0:45', label: t.value('gel_30') })
    }

    return items
  })

  const formatTime = (date: Date | string) => {
    if (!date) return ''
    const d = typeof date === 'string' ? new Date(date) : date
    if (!(d instanceof Date) || isNaN(d.getTime())) return ''
    const { formatDate } = useFormat()
    return formatDate(d, 'HH:mm')
  }

  const timeRange = computed(() =>
    t.value('time_range', { start: formatTime(start.value), end: formatTime(end.value) })
  )

  const windowIcon = computed(() => {
    switch (props.type) {
      case 'PRE_WORKOUT':
        return 'i-ph-sun-bold'
      case 'INTRA_WORKOUT':
        return 'i-ph-person-simple-bike-bold'
      case 'POST_WORKOUT':
        return 'i-ph-battery-charging-bold'
      case 'TRANSITION':
        return 'i-ph-arrows-left-right-bold'
      default:
        return 'i-ph-fork-knife-bold'
    }
  })

  const compliance = computed(() => {
    if (props.targetCarbs === 0) return 'NONE'
    if (carbsLogged.value >= props.targetCarbs * 0.8) return 'HIT'
    if (carbsLogged.value > 0) return 'PARTIAL'
    return 'PENDING'
  })

  const isDone = computed(
    () => compliance.value === 'HIT' || (compliance.value === 'NONE' && hasLogged.value)
  )
  const markerClass = computed(() => {
    if (isDone.value) return 'border-primary bg-primary text-inverted'
    if (hasLogged.value) return 'border-primary bg-default text-primary'
    return 'border-dashed border-accented bg-default text-muted'
  })
  const statusText = computed(() => {
    if (isDone.value) return t.value('window_logged')
    if (hasLogged.value) return t.value('window_partly_logged')
    return t.value(
      !props.untimed && end.value < new Date() ? 'window_not_logged' : 'status_planned'
    )
  })

  // Named foods are only suggested when the athlete's constraints are known and none conflict -
  // this is the one nutrition surface that names food without going through the recommendation
  // service, which filters on allergies and dietary profile.
  const recommendationText = computed(() =>
    t.value(fuelingSuggestionKey(props.targetCarbs, props.dietaryConstraints ?? null))
  )

  function getGelCountLabel(carbs: number) {
    const count = Math.round(carbs / 30)

    if (count <= 0) return t.value('water_only')

    return t.value('take_gels', { count })
  }

  function getItemTime(item: any) {
    const { getUserDateFromLocal } = useFormat()
    const timeVal = item.logged_at || item.date || item._heuristic_time
    if (!timeVal) return null

    let date: Date
    if (typeof timeVal === 'string' && /^\d{2}:\d{2}$/.test(timeVal)) {
      // Use the nutrition date from context if available, otherwise fallback to today
      const dateStr = (item.date || new Date().toISOString()).split('T')[0]
      date = getUserDateFromLocal(dateStr, `${timeVal}:00`)
    } else {
      // Handle YYYY-MM-DD HH:mm:ss by replacing space with T
      const normalized = typeof timeVal === 'string' ? timeVal.replace(' ', 'T') : timeVal
      date = new Date(normalized)
    }

    if (isNaN(date.getTime())) return null

    // If it's exactly midnight UTC, it might be just a date without time info
    // Only show if we explicitly have a time string or heuristic time
    if (
      date.getUTCHours() === 0 &&
      date.getUTCMinutes() === 0 &&
      !item.logged_at &&
      !item._heuristic_time
    ) {
      return null
    }

    return formatTime(date)
  }

  function itemDetails(item: any) {
    const unit = item.unit || 'g'
    const amount = item.amount ? `${item.amount}${unit.length > 2 ? ` ${unit}` : unit}` : ''
    return [getItemTime(item), amount, `${formatKcal(item.calories)} kcal`]
      .filter(Boolean)
      .join(' · ')
  }

  function getSupplementIcon(supp: string) {
    const s = supp.toLowerCase()
    if (s.includes('caffeine')) return 'i-ph-pill-bold'
    if (s.includes('nitrate')) return 'i-ph-beer-bottle-bold'
    if (s.includes('bicarbonate')) return 'i-ph-flask-bold'
    return 'i-ph-plus-circle-bold'
  }

  function handleItemEdit(item: any) {
    if (props.isLocked) return
    emit('edit', item)
  }
</script>
