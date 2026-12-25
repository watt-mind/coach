<template>
  <div class="flex items-center gap-1.5" :class="compact ? 'text-xs' : 'text-sm'">
    <div
      :role="iconOnly ? 'img' : undefined"
      :aria-label="iconOnly ? trendLabel : undefined"
      class="flex items-center justify-center rounded-full flex-shrink-0"
      :class="[trend.color, compact ? 'w-4 h-4 bg-opacity-10' : 'w-5 h-5 bg-opacity-10']"
    >
      <UIcon :name="trend.icon" :class="compact ? 'w-3 h-3' : 'w-4 h-4'" />
    </div>

    <div v-if="!iconOnly" class="flex flex-col leading-none">
      <span v-if="!valueOnly" class="font-semibold whitespace-nowrap" :class="trend.color">
        {{ trendLabel }}
      </span>
      <span v-if="showValue || valueOnly" class="font-semibold mt-0.5" :class="trend.color">
        {{ formattedChange }}
      </span>
    </div>
    <span
      v-else-if="showValue"
      class="font-semibold whitespace-nowrap"
      :class="[trend.color, compact ? 'text-2xs' : 'text-xs']"
    >
      {{ formattedChange }}
    </span>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import type { TrendType } from '~/composables/useTrend'

  const props = defineProps<{
    current: number
    previous: number | number[]
    type?: TrendType
    label?: string
    compact?: boolean
    iconOnly?: boolean
    valueOnly?: boolean
    showValue?: boolean
    threshold?: number
    /** Show the change in points. Use it for values that cross zero, such as TSB. */
    absolute?: boolean
  }>()

  const { t } = useTranslate('common')
  const { calculateTrend } = useTrend()

  const trend = computed(() => {
    return calculateTrend(
      props.current,
      props.previous,
      props.type || 'higher-is-better',
      props.threshold || 1
    )
  })

  const trendLabel = computed(() => props.label || t.value(`trend_${trend.value.label}`))

  const formattedChange = computed(() => {
    const { delta, percent } = trend.value
    // A percentage of almost nothing says nothing, such as fatigue after a long break.
    const inPoints = props.absolute || Math.abs(props.current - delta) < 1
    const change = Math.round(inPoints ? delta : percent)
    return `${change > 0 ? '+' : ''}${change}${inPoints ? '' : '%'}`
  })
</script>
