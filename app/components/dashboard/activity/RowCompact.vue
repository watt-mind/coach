<template>
  <div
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
            {{ item.title }}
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
      name="i-heroicons-chevron-right"
      class="w-4 h-4 text-dimmed group-hover:text-primary-500 transition-colors shrink-0"
    />
  </div>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { formatGarminDevice } from '~/utils/attribution-rules'

  const props = defineProps<{
    item: any
    dateLabel: string
  }>()

  defineEmits(['click'])

  const sourceLabel = computed(() => {
    if (props.item.type !== 'workout') return ''
    const { source: provider, deviceName } = props.item
    if (provider === 'garmin') return formatGarminDevice(deviceName)
    // Garmin has to be named too when its data came through another service.
    if (/garmin/i.test(deviceName || '')) {
      return [providerLabel.value, deviceName].filter(Boolean).join(' · ')
    }
    return providerLabel.value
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
