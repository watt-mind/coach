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
          <span v-if="sourceLabel" class="mt-0.5 block text-2xs font-medium text-muted">
            {{ sourceLabel }}
          </span>
        </div>
      </div>

      <!-- Inline Metrics -->
      <div class="flex items-center gap-2.5 text-xs text-muted truncate leading-none mt-1">
        <template v-for="(detail, i) in compactDetails" :key="i">
          <div class="flex items-center gap-1">
            <span v-if="detail.shortLabel" class="text-xs font-medium text-muted">{{
              detail.shortLabel
            }}</span>
            <span class="text-xs text-muted">{{ detail.value }}</span>
          </div>
        </template>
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

  const compactDetails = computed(() => {
    // Map long labels to short ones or keep as is
    // e.g. Protein -> P, Carbs -> C, Avg HR -> HR
    if (!props.item.details || !Array.isArray(props.item.details)) return []

    return props.item.details
      .map((d: any) => {
        let shortLabel = d.label
        const value = d.value

        if (d.label === 'Sleep') shortLabel = t.value('activity_metric_sleep')
        if (d.label === 'Protein') shortLabel = 'P'
        if (d.label === 'Carbs') shortLabel = 'C'
        if (d.label === 'Fat') shortLabel = 'F'
        if (d.label === 'Calories') shortLabel = '' // Usually implied 876 kcal
        if (d.label === 'Avg HR') shortLabel = 'HR'
        if (d.label === 'Avg Power') shortLabel = 'Pwr'
        if (d.label === 'Duration') shortLabel = '' // Implied 52m
        if (d.label === 'TSS') shortLabel = 'TSS'

        return {
          ...d,
          shortLabel,
          value
        }
      })
      .slice(0, 3) as any[] // Limit to 3 metrics
  })
</script>
