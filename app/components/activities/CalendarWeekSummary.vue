<template>
  <button
    type="button"
    class="flex flex-col bg-default p-2.5 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
    @click="$emit('open')"
  >
    <span class="text-2xs font-medium" :class="isCurrent ? 'text-primary' : 'text-muted'">
      {{ t('page_week_number', { week: weekNumber }) }}
    </span>

    <span v-if="totalDuration" class="mt-1 whitespace-nowrap tabular-nums">
      <span class="text-base font-semibold text-highlighted">{{
        isAhead ? hours(totalDuration) : hours(summary.duration, !hasPlan)
      }}</span>
      <span v-if="hasPlan && !isAhead" class="text-xs text-muted">
        / {{ hours(totalDuration) }}</span
      >
    </span>
    <span v-if="isAhead" class="text-2xs text-muted">
      {{ $t({ key: 'status_planned', ns: 'a11y' }) }}
    </span>
    <span
      v-else-if="hasPlan"
      class="mt-1 block h-1 w-full overflow-hidden rounded-full bg-elevated"
    >
      <span class="block h-full rounded-full bg-primary" :style="{ width: `${progress}%` }" />
    </span>

    <span
      v-if="summary.tss || summary.targetTss"
      class="mt-1.5 whitespace-nowrap text-xs font-medium tabular-nums text-toned"
    >
      {{ loadText }} TSS
    </span>
    <span v-if="summary.ctl != null" class="text-2xs tabular-nums text-muted">
      {{ t('week_fitness') }} {{ Math.round(summary.ctl) }}
    </span>
  </button>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import type { getWeekSummary } from '~/composables/useWeekSummary'

  /** The week at a glance: hours and load, against the original plan. */
  const props = defineProps<{
    weekNumber: number
    isCurrent: boolean
    isPast: boolean
    summary: ReturnType<typeof getWeekSummary>
  }>()

  defineEmits<{ open: [] }>()

  const { t } = useTranslate('activities')

  const totalDuration = computed(() => props.summary.targetDuration || props.summary.duration)
  const hasPlan = computed(() => props.summary.targetDuration > 0)
  /** Nothing done yet: the plan is the number to show, not a zero. */
  const isAhead = computed(() => hasPlan.value && !props.isPast && !props.summary.hasCompleted)
  const progress = computed(() =>
    totalDuration.value
      ? Math.min(100, Math.round((props.summary.duration / totalDuration.value) * 100))
      : 0
  )

  const loadText = computed(() => {
    const total = formatNumber(props.summary.targetTss || props.summary.tss)
    return props.summary.targetTss && !isAhead.value
      ? `${formatNumber(props.summary.tss)} / ${total}`
      : total
  })

  const hours = (seconds: number, withUnit = true) =>
    formatNumber(seconds / 3600, 1, { trimZeros: true }) + (withUnit ? ' h' : '')
</script>
