<template>
  <div
    v-press
    class="group flex items-center gap-3 py-3 cursor-pointer"
    @click="
      () => {
        void $emit('click')
      }
    "
  >
    <!-- Icon -->
    <UIcon :name="item.icon" class="size-5 shrink-0 text-muted" />

    <!-- Content -->
    <div class="flex-1 min-w-0 flex flex-col justify-center gap-0.5">
      <div class="flex items-start justify-between">
        <div class="min-w-0 pr-2">
          <span
            class="block truncate text-sm font-medium text-highlighted transition-colors group-hover:text-primary"
          >
            {{ title }}
          </span>
        </div>
        <div class="shrink-0 text-right">
          <span class="block text-xs font-medium text-muted">
            {{ dateLabel }}
          </span>
        </div>
      </div>

      <!-- Inline Metrics -->
      <div
        class="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs leading-none text-muted"
      >
        <template v-for="(detail, i) in compactDetails" :key="i">
          <div class="flex items-center gap-1">
            <span v-if="detail.shortLabel" class="text-xs font-medium text-muted">{{
              detail.shortLabel
            }}</span>
            <span class="text-xs text-muted">{{ detail.value }}</span>
          </div>
        </template>
        <span v-if="sourceLabel" class="ms-auto text-2xs">{{ sourceLabel }}</span>
      </div>
    </div>

    <!-- Chevron -->
    <UIcon
      name="i-ph-caret-right-bold"
      class="w-4 h-4 text-dimmed group-hover:text-primary transition-colors shrink-0"
    />
  </div>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { useTranslate } from '@tolgee/vue'
  import { getGarminCredit } from '#shared/garmin'

  const props = defineProps<{
    item: any
    dateLabel: string
  }>()

  defineEmits(['click'])

  const { t } = useTranslate('dashboard')

  // The API writes these two titles in English.
  const title = computed(() => {
    if (props.item.type === 'wellness') return t.value('activity_wellness_check')
    if (props.item.type === 'nutrition' && props.item.title === 'Nutrition')
      return t.value('activity_nutrition')
    const meals =
      props.item.type === 'nutrition' && /^Nutrition \((\d+) meals?\)$/.exec(props.item.title)
    return meals
      ? t.value('activity_nutrition_title', { count: Number(meals[1]) })
      : props.item.title
  })

  const sourceLabel = computed(() => {
    if (props.item.type !== 'workout') return ''
    const garmin = getGarminCredit(props.item)
    if (props.item.source === 'garmin') return garmin
    return [providerLabel.value, garmin].filter(Boolean).join(' · ')
  })

  const providerLabel = computed(() => {
    if (props.item.sourceName) return props.item.sourceName
    if (!props.item.source) return ''

    const source = String(props.item.source)
    if (source === 'intervals') return 'Intervals.icu'
    return source.charAt(0).toUpperCase() + source.slice(1)
  })

  // Heart rate, power, calories and time say what they are by their unit.
  const DETAIL_LABELS: Record<string, string> = {
    Sleep: 'activity_metric_sleep',
    Stress: 'activity_metric_stress',
    Fatigue: 'activity_metric_fatigue',
    Mood: 'activity_metric_mood',
    Recovery: 'activity_metric_recovery',
    Protein: 'data_col_protein',
    Carbs: 'data_col_carbs',
    Fat: 'data_col_fat'
  }
  const WITHOUT_LABEL = ['Avg HR', 'Avg Power', 'Calories', 'Duration']

  const detailLabel = (label: string) => {
    const key = DETAIL_LABELS[label]
    if (key) return t.value(key)
    return WITHOUT_LABEL.includes(label) ? '' : label
  }

  /** The API sends "7.9h" and "185W". Readers get "7,9 h" in German and "185 W". */
  const detailValue = (label: string, value: string) => {
    const [, number, unit = label === 'Calories' ? 'kcal' : ''] =
      /^(\d+(?:\.\d+)?)\s?(h|g|W|bpm|ms)?$/.exec(value) ?? []
    if (!number) return value
    return `${formatNumber(number, number.split('.')[1]?.length ?? 0)} ${unit}`.trim()
  }

  const compactDetails = computed(() => {
    if (!Array.isArray(props.item.details)) return []
    return props.item.details.slice(0, 3).map((detail: any) => ({
      ...detail,
      shortLabel: detailLabel(detail.label),
      value: detailValue(detail.label, String(detail.value))
    }))
  })
</script>
