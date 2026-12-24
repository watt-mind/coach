<template>
  <div v-bind="attrs" class="relative pl-8 pb-10 border-l border-default last:border-0 last:pb-0">
    <!-- Timeline Icon -->
    <div
      class="absolute left-[-11px] top-0 w-5 h-5 rounded-full border-2 bg-default z-10 flex items-center justify-center"
      :class="statusBorderClass"
    >
      <UIcon :name="windowIcon" class="w-3 h-3" :class="statusTextClass" />
    </div>

    <!-- Content Card -->
    <div class="space-y-4">
      <!-- Window Header -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <div class="flex items-center gap-2">
            <h3 class="text-sm font-semibold text-highlighted">
              {{ title }}
            </h3>
            <div v-if="!isLocked" class="flex items-center gap-1 ml-1">
              <UButton
                :aria-label="$t({ key: 'a11y_add', ns: 'common' })"
                icon="i-ph-plus-circle-bold"
                variant="ghost"
                color="neutral"
                size="xs"
                class="opacity-40 hover:opacity-100 transition-opacity"
                @click="
                  () => {
                    void $emit('add', { type, meals })
                  }
                "
              />
              <UButton
                :aria-label="$t({ key: 'a11y_suggest', ns: 'common' })"
                icon="i-ph-sparkle-bold"
                variant="ghost"
                color="primary"
                size="xs"
                class="opacity-40 hover:opacity-100 transition-opacity"
                @click="
                  () => {
                    void $emit('addAi', { type, meals })
                  }
                "
              />
            </div>
          </div>
          <p class="text-xs font-medium text-muted">
            {{ formatWindowDateTimeRange(startTime, endTime) }}
          </p>
        </div>

        <!-- Targets Chips -->
        <div class="flex flex-wrap gap-2">
          <button
            v-if="targetCarbs > 0"
            type="button"
            class="flex items-center gap-1.5 py-1"
            :title="t('explain_carb_target')"
            @click="
              () => {
                showCarbExplainModal = true
              }
            "
          >
            <UIcon name="i-ph-bread-bold" class="w-3.5 h-3.5" :class="carbChipTextClass" />
            <span class="text-xs font-semibold" :class="carbChipTextClass">
              {{ Math.round(actualCarbs) }}/{{ Math.round(targetCarbs) }}g
            </span>
            <UIcon
              v-if="compliance === 'HIT'"
              name="i-ph-check-circle-bold"
              class="w-3.5 h-3.5 text-success"
            />
            <UIcon
              v-else-if="compliance === 'PARTIAL'"
              name="i-ph-clock-bold"
              class="w-3.5 h-3.5 text-warning"
            />
          </button>
          <div v-if="targetProtein > 0" class="flex items-center gap-1.5 py-1">
            <UIcon name="i-ph-egg-bold" class="size-3.5 text-dimmed" />
            <span class="text-xs font-medium tabular-nums text-muted"
              >{{ formatMacro(targetProtein) }}g</span
            >
          </div>

          <!-- Supplement Pips -->
          <div
            v-if="chartSettings.showSupplements && supplements?.length"
            class="flex gap-1 ml-1 border-l border-default pl-2"
          >
            <UTooltip v-for="supp in supplements" :key="supp" :text="supp">
              <UIcon :name="getSupplementIcon(supp)" class="size-5 shrink-0 text-muted" />
            </UTooltip>
          </div>
        </div>
      </div>

      <!-- Hydration Card (Intra-Workout Only) -->

      <div
        v-if="
          !chartSettings.hideHydration && type === 'INTRA_WORKOUT' && (targetFluid || targetSodium)
        "
        class="space-y-3"
      >
        <!-- Fueling Script (Hide if target hit or 2+ hours past) -->

        <div
          v-if="
            targetCarbs > 0 &&
            compliance !== 'HIT' &&
            !(chartSettings.hidePastSuggestions && isPastWindow)
          "
          class="bg-warning/5 rounded-xl p-4"
        >
          <div class="flex items-center justify-between mb-2">
            <div class="flex items-center gap-2">
              <UIcon name="i-ph-file-text-bold" class="w-4 h-4 text-muted" />

              <span class="text-xs font-semibold text-warning">{{ t('intra_script') }}</span>
            </div>

            <UBadge
              v-if="strategyLabel"
              variant="soft"
              color="warning"
              size="xs"
              class="font-semibold text-2xs"
              :class="{ 'animate-pulse': fuelState === 3 }"
            >
              {{ strategyLabel }}
            </UBadge>
          </div>

          <p class="text-xs font-semibold text-warning">
            {{
              t('carbs_per_hour', {
                grams: Math.round(
                  targetCarbs / (Math.abs(end.getTime() - start.getTime()) / 3600000)
                )
              })
            }}

            <span class="font-normal opacity-80">({{ getGelCountLabel(targetCarbs) }})</span>
          </p>

          <!-- Fueling Checklist -->
          <div
            v-if="intraScriptItems.length > 0"
            class="mt-4 border-t border-warning/25 pt-4 divide-y divide-default"
          >
            <div
              v-for="item in intraScriptItems"
              :key="item.time"
              class="flex items-center gap-3 py-3 first:pt-0 last:pb-0"
            >
              <UCheckbox
                :label="item.label"
                color="primary"
                :ui="{
                  label: 'text-xs font-semibold text-warning',
                  container: 'flex items-center gap-2'
                }"
              />
              <div
                class="ml-auto text-2xs font-semibold px-2 py-0.5 rounded bg-warning/10 text-warning"
              >
                {{ item.time }}
              </div>
            </div>
          </div>
        </div>

        <div>
          <div class="flex items-center gap-2 mb-3">
            <span class="text-xs font-medium text-muted">{{ t('hydration_electrolytes') }}</span>
          </div>

          <div class="grid grid-cols-2 gap-4">
            <div class="flex items-center gap-3">
              <div>
                <div class="text-xs font-medium text-muted">
                  {{ t('fluid_target') }}
                </div>

                <div class="text-sm font-semibold text-highlighted">
                  {{ (targetFluid || 0) / 1000 }}L
                </div>
              </div>
            </div>

            <div class="flex items-center gap-3">
              <div>
                <div class="text-xs font-medium text-muted">
                  {{ t('sodium_target') }}
                </div>

                <div class="text-sm font-semibold text-highlighted">{{ targetSodium }}mg</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- AI Recommendations Tool (If empty and not locked) -->
      <div
        v-if="
          items.length === 0 &&
          !isLocked &&
          type !== 'DAILY_BASE' &&
          compliance !== 'HIT' &&
          !(chartSettings.hidePastSuggestions && isPastWindow)
        "
        class="bg-muted rounded-xl p-4 border border-dashed border-default"
      >
        <div class="flex items-center gap-2 mb-2">
          <UIcon name="i-ph-sparkle-bold" class="w-4 h-4 text-muted" />
          <span class="text-xs font-medium text-muted">{{ t('coach_suggests') }}</span>
        </div>
        <p class="text-xs text-toned leading-relaxed">
          {{ recommendationText }}
        </p>
      </div>

      <!-- Logged Items -->
      <div v-if="mealGroupedItems.length > 0" class="space-y-6">
        <div v-for="group in mealGroupedItems" :key="group.meal" class="space-y-2">
          <!-- Meal Sub-heading (Always show if scheduled or window covers multiple meals) -->
          <div
            v-if="group.isScheduled || canShowMealSubheadings"
            class="mb-1 flex items-center gap-2"
          >
            <span class="text-xs font-medium text-muted">
              {{ mealHeading(group) }}
            </span>
            <div class="h-px flex-1 bg-elevated" />
          </div>

          <div v-if="group.items.length > 0" class="divide-y divide-default">
            <div
              v-for="(item, idx) in group.items"
              :key="item.id || `${group.meal}-item-${idx}`"
              class="group flex flex-col gap-1 py-2"
              :class="{ 'cursor-pointer': !isLocked }"
              :role="!isLocked ? 'button' : undefined"
              :tabindex="!isLocked ? 0 : undefined"
              @click="
                () => {
                  void handleItemEdit(item)
                }
              "
              @keydown.enter.prevent="handleItemEdit(item)"
              @keydown.space.prevent="handleItemEdit(item)"
            >
              <!-- Row 1: Title and Actions -->
              <div class="flex items-center justify-between gap-4">
                <div class="text-sm font-semibold text-highlighted min-w-0 flex-1">
                  <span class="truncate block">{{ item.name || item.product_name }}</span>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                  <UBadge
                    v-if="item.absorptionType"
                    :color="getAbsorptionColor(item.absorptionType)"
                    variant="subtle"
                    size="xs"
                    class="text-2xs font-semibold capitalize px-1 py-0 leading-none"
                  >
                    {{ item.absorptionType }}
                  </UBadge>
                  <UButton
                    v-if="!isLocked"
                    :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                    icon="i-ph-note-pencil-bold"
                    variant="ghost"
                    color="neutral"
                    size="xs"
                    class="opacity-0 group-hover:opacity-100 transition-opacity -my-1"
                    @click.stop="handleItemEdit(item)"
                  />
                </div>
              </div>

              <!-- Row 2: Secondary Info and Macros -->
              <div class="flex items-center justify-between gap-2">
                <div class="text-xs text-muted font-medium flex items-center gap-1.5 min-w-0">
                  <span v-if="getItemTime(item)" class="shrink-0">{{ getItemTime(item) }}</span>
                  <span v-if="getItemTime(item)" class="shrink-0">•</span>
                  <span class="truncate"
                    >{{ item.amount
                    }}{{ (item.unit || 'g').length > 2 ? ` ${item.unit}` : item.unit || 'g' }} •
                    {{ formatKcal(item.calories) }} kcal</span
                  >
                </div>

                <div class="flex items-center gap-3 shrink-0">
                  <span class="text-xs font-medium tabular-nums text-muted whitespace-nowrap">
                    {{ formatMacro(item.carbs) }}<span class="text-2xs ml-0.5">g C</span>
                  </span>
                  <span class="text-xs font-medium tabular-nums text-muted whitespace-nowrap">
                    {{ formatMacro(item.protein) }}<span class="text-2xs ml-0.5">g P</span>
                  </span>
                </div>
              </div>
            </div>
          </div>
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
            <span class="font-semibold text-highlighted">{{ Math.round(actualCarbs) }}g</span>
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
  import { fuelingSuggestionText } from '~/utils/nutrition-suggestions'
  import { groupWindowItemsByMeal } from '~/utils/nutrition-meal-groups'

  const { t } = useTranslate('nutrition')
  const { formatLocalizedDate } = useLocalizedDate()

  defineOptions({
    inheritAttrs: false
  })

  const attrs = useAttrs()

  const props = defineProps<{
    type: string
    title: string
    startTime: Date | string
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

  const mealGroupedItems = computed(() =>
    groupWindowItemsByMeal(props.items || [], props.meals || [])
  )

  // The four stored buckets have translated names; slots named by the athlete stay as written.
  const mealHeading = (group: { meal: string; label: string }) =>
    ['breakfast', 'lunch', 'dinner', 'snacks'].includes(group.meal)
      ? t.value(`meal_${group.meal}`)
      : group.label

  const canShowMealSubheadings = computed(() => {
    // Only show subheadings if the window covers multiple logical meal types
    // and it's a daily base window (not a workout-specific window which is usually one thing)
    return mealGroupedItems.value.length > 1 || props.type === 'DAILY_BASE'
  })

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
  const actualCarbs = computed(() => props.items.reduce((sum, item) => sum + (item.carbs || 0), 0))
  const windowRemainingCarbs = computed(() => Math.max(0, props.targetCarbs - actualCarbs.value))
  const carbChipClass = computed(() => {
    if (compliance.value === 'HIT') {
      return 'bg-success/10 border-success/25'
    }
    if (compliance.value === 'PARTIAL') {
      return 'bg-warning/10 border-warning/25'
    }
    return 'bg-warning/10 border-warning/25'
  })
  const carbChipTextClass = computed(() => {
    if (compliance.value === 'HIT') return 'text-success'
    if (compliance.value === 'PARTIAL') return 'text-warning'
    return 'text-warning'
  })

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

  const formatWindowDateTimeRange = (startTime: Date | string, endTime: Date | string) => {
    if (!startTime || !endTime) return ''
    const startDate = typeof startTime === 'string' ? new Date(startTime) : startTime
    const endDate = typeof endTime === 'string' ? new Date(endTime) : endTime
    if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) return ''

    const { formatDate, timezone } = useFormat()
    const startDay = formatLocalizedDate(startDate, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      timeZone: timezone.value
    })
    const endDay = formatLocalizedDate(endDate, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      timeZone: timezone.value
    })
    const startClock = formatDate(startDate, 'HH:mm')
    const endClock = formatDate(endDate, 'HH:mm')

    if (startDay === endDay) return `${startDay} • ${startClock} — ${endClock}`
    return `${startDay} ${startClock} — ${endDay} ${endClock}`
  }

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

  const statusBorderClass = computed(() => {
    if (compliance.value === 'HIT') return 'border-success bg-success/10'
    if (props.items.length > 0) return 'border-warning/25 bg-warning/10'
    return 'border-default'
  })

  const statusTextClass = computed(() => {
    if (compliance.value === 'HIT') return 'text-success'
    if (props.items.length > 0) return 'text-warning'
    return 'text-muted'
  })

  const compliance = computed(() => {
    if (props.targetCarbs === 0) return 'NONE'
    if (actualCarbs.value >= props.targetCarbs * 0.8) return 'HIT'
    if (actualCarbs.value > 0) return 'PARTIAL'
    return 'PENDING'
  })

  // Named foods are only suggested when the athlete's constraints are known and none conflict -
  // this is the one nutrition surface that names food without going through the recommendation
  // service, which filters on allergies and dietary profile.
  const recommendationText = computed(() =>
    fuelingSuggestionText(props.targetCarbs, props.dietaryConstraints ?? null)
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

  function getAbsorptionColor(type: string) {
    switch (type) {
      case 'SIMPLE':
        return 'primary'
      case 'INTERMEDIATE':
        return 'warning'
      case 'COMPLEX':
        return 'neutral'
      default:
        return 'neutral'
    }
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
