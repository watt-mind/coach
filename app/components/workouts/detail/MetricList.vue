<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { metricTooltipKeys } from '~/utils/tooltips'

  defineProps<{
    metrics: {
      key: string
      label: string
      /** English name of the metric, for its explanation and its history. */
      metricKey?: string
      value: string
      source?: string
    }[]
  }>()

  const emit = defineEmits<{ 'open-metric': [metric: any] }>()

  const { t: tt } = useTranslate('workout-tooltips')
</script>

<template>
  <div class="grid grid-cols-1 gap-x-8 md:grid-cols-2 lg:grid-cols-3">
    <div
      v-for="metric in metrics"
      :key="metric.key"
      v-press
      :aria-description="
        metricTooltipKeys[metric.metricKey ?? metric.label]
          ? tt(metricTooltipKeys[metric.metricKey ?? metric.label]!)
          : undefined
      "
      class="flex justify-between py-2.5 border-b border-default group cursor-pointer hover:bg-muted px-2 -mx-2 transition-colors"
      @click="
        () => {
          void emit('open-metric', {
            key: metric.metricKey || metric.label,
            label: metric.label,
            value: metric.value
          })
        }
      "
    >
      <div class="flex items-center gap-2">
        <UTooltip
          v-if="metricTooltipKeys[metric.metricKey ?? metric.label]"
          :popper="{ placement: 'top' }"
          :ui="{ content: 'w-[300px] h-auto whitespace-normal' }"
          arrow
        >
          <span
            class="text-xs font-medium text-muted border-b border-dashed border-accented cursor-help group-hover:text-primary group-hover:border-primary/25 transition-colors"
            >{{ metric.label }}</span
          >
          <template #content>
            <div class="text-left text-sm">
              {{ tt(metricTooltipKeys[metric.metricKey ?? metric.label]!) }}
            </div>
          </template>
        </UTooltip>
        <span
          v-else
          class="text-xs font-medium text-muted group-hover:text-primary transition-colors"
        >
          {{ metric.label }}
        </span>
        <UBadge
          v-if="metric.source === 'fit'"
          color="neutral"
          variant="soft"
          size="xs"
          class="font-semibold text-2xs"
        >
          FIT
        </UBadge>
      </div>
      <div class="flex items-center gap-2">
        <span class="text-sm font-semibold text-highlighted">{{ metric.value }}</span>
        <UIcon
          name="i-ph-magnifying-glass-bold"
          class="w-3.5 h-3.5 text-dimmed opacity-0 group-hover:opacity-100"
        />
      </div>
    </div>
  </div>
</template>
