<template>
  <div class="space-y-5">
    <!-- Header -->
    <div class="flex items-center justify-between">
      <h3 class="text-sm font-semibold text-highlighted flex items-center gap-2">
        <UIcon name="i-ph-moon-bold" class="size-4 text-primary" />
        {{ t('sleep_title') }}
      </h3>
      <UBadge
        v-if="performancePercentage !== null"
        :color="getScoreColor(performancePercentage) as any"
        variant="subtle"
      >
        {{ t('sleep_performance_value', { value: performancePercentage }) }}
      </UBadge>
    </div>

    <!-- Sleep Stages Chart -->
    <div>
      <h4 class="text-xs font-medium text-muted mb-2">
        {{ t('sleep_stages') }}
      </h4>
      <div class="h-3 w-full flex rounded-full overflow-hidden mb-3">
        <div
          v-if="percentages.awake > 0"
          class="h-full bg-data-amber"
          :style="{ width: `${percentages.awake}%` }"
          :title="t('sleep_awake')"
        />
        <div
          v-if="percentages.light > 0"
          class="h-full bg-data-cyan"
          :style="{ width: `${percentages.light}%` }"
          :title="t('sleep_light_sleep')"
        />
        <div
          v-if="percentages.rem > 0"
          class="h-full bg-data-purple"
          :style="{ width: `${percentages.rem}%` }"
          :title="t('sleep_rem_sleep')"
        />
        <div
          v-if="percentages.sws > 0"
          class="h-full bg-data-indigo"
          :style="{ width: `${percentages.sws}%` }"
          :title="t('sleep_deep_sws')"
        />
      </div>

      <!-- Legend -->
      <div class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-toned">
        <div class="flex items-center gap-1.5">
          <div class="size-2 rounded-full bg-data-amber" />
          <span>{{ t('sleep_awake_time', { time: formatDuration(durations.awake) }) }}</span>
        </div>
        <div class="flex items-center gap-1.5">
          <div class="size-2 rounded-full bg-data-cyan" />
          <span>{{ t('sleep_light_time', { time: formatDuration(durations.light) }) }}</span>
        </div>
        <div class="flex items-center gap-1.5">
          <div class="size-2 rounded-full bg-data-purple" />
          <span>REM ({{ formatDuration(durations.rem) }})</span>
        </div>
        <div class="flex items-center gap-1.5">
          <div class="size-2 rounded-full bg-data-indigo" />
          <span>{{ t('sleep_deep_time', { time: formatDuration(durations.sws) }) }}</span>
        </div>
      </div>
    </div>

    <!-- Key Metrics Grid -->
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-default pt-4">
      <div v-if="efficiencyPercentage !== null">
        <div class="text-xs font-medium text-muted mb-1">{{ t('sleep_efficiency') }}</div>
        <div class="text-xl font-semibold text-highlighted">
          {{ formatNumber(efficiencyPercentage) }}%
        </div>
        <div class="text-xs text-muted mt-1">{{ t('sleep_efficiency_help') }}</div>
      </div>

      <div v-if="consistencyPercentage !== null">
        <div class="text-xs font-medium text-muted mb-1">{{ t('sleep_consistency') }}</div>
        <div class="text-xl font-semibold text-highlighted">{{ consistencyPercentage }}%</div>
        <div class="text-xs text-muted mt-1">{{ t('sleep_consistency_help') }}</div>
      </div>

      <div v-if="respiratoryRate !== null">
        <div class="text-xs font-medium text-muted mb-1">{{ t('sleep_respiratory_rate') }}</div>
        <div class="text-xl font-semibold text-highlighted">
          {{ formatNumber(respiratoryRate, 1) }}
        </div>
        <div class="text-xs text-muted mt-1">{{ t('sleep_breaths') }}</div>
      </div>

      <div v-if="disturbances !== null">
        <div class="text-xs font-medium text-muted mb-1">{{ t('sleep_disturbances') }}</div>
        <div class="text-xl font-semibold text-highlighted">
          {{ disturbances }}
        </div>
        <div class="text-xs text-muted mt-1">{{ t('sleep_wake_events') }}</div>
      </div>
    </div>

    <!-- Sleep Need vs Actual (Whoop specific feature) -->
    <div v-if="sleepNeeded !== null" class="border-t border-default pt-4">
      <div class="flex justify-between items-end mb-2">
        <span class="text-sm font-medium">{{ t('sleep_performance') }}</span>
        <div class="text-right">
          <span
            class="text-lg font-semibold"
            :class="getScoreTextColor(performancePercentage || 0)"
          >
            {{ formatDuration(totalSleepTime) }}
          </span>
          <span class="text-sm text-muted">
            / {{ t('sleep_needed', { time: formatDuration(sleepNeeded) }) }}</span
          >
        </div>
      </div>
      <UProgress
        v-if="performancePercentage !== null"
        :aria-label="t('sleep_performance')"
        :model-value="Math.min(100, Math.max(0, performancePercentage))"
        :color="getScoreColor(performancePercentage) as any"
        size="lg"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('fitness')

  const props = defineProps<{
    sleep: any
  }>()

  // Unified durations normalized to milliseconds
  const durations = computed(() => {
    const s = props.sleep

    // Whoop format check
    if (s?.score?.stage_summary) {
      const sum = s.score.stage_summary
      return {
        awake: sum.total_awake_time_milli || 0,
        light: sum.total_light_sleep_time_milli || 0,
        rem: sum.total_rem_sleep_time_milli || 0,
        sws: sum.total_slow_wave_sleep_time_milli || 0,
        totalInBed: sum.total_in_bed_time_milli || 0
      }
    }

    // Generic format (assuming props.sleep IS the normalized object from Wellness)
    const asleepSecs = (s.lightSecs || 0) + (s.remSecs || 0) + (s.deepSecs || 0)
    return {
      awake: (s.awakeSecs || 0) * 1000,
      light: (s.lightSecs || 0) * 1000,
      rem: (s.remSecs || 0) * 1000,
      sws: (s.deepSecs || 0) * 1000,
      totalInBed: ((s.totalSecs || asleepSecs) + (s.awakeSecs || 0)) * 1000
    }
  })

  const totalSleepTime = computed(() => {
    return durations.value.light + durations.value.rem + durations.value.sws
  })

  const percentages = computed(() => {
    const total = durations.value.totalInBed || 1 // Avoid division by zero

    return {
      awake: (durations.value.awake / total) * 100,
      light: (durations.value.light / total) * 100,
      rem: (durations.value.rem / total) * 100,
      sws: (durations.value.sws / total) * 100
    }
  })

  const performancePercentage = computed(() => {
    if (props.sleep?.score?.sleep_performance_percentage !== undefined) {
      return props.sleep.score.sleep_performance_percentage
    }
    return null
  })

  const efficiencyPercentage = computed(() => {
    if (props.sleep?.score?.sleep_efficiency_percentage !== undefined) {
      return props.sleep.score.sleep_efficiency_percentage
    }
    if (!props.sleep?.score?.stage_summary && props.sleep?.awakeSecs == null) return null
    const { totalInBed, awake } = durations.value
    if (!totalInBed || totalInBed <= awake) return null
    return ((totalInBed - awake) / totalInBed) * 100
  })

  const consistencyPercentage = computed(
    () => props.sleep?.score?.sleep_consistency_percentage || null
  )
  const respiratoryRate = computed(() => props.sleep?.score?.respiratory_rate || null)
  const disturbances = computed(() => props.sleep?.score?.stage_summary?.disturbance_count || null)

  const sleepNeeded = computed(() => {
    const sn = props.sleep?.score?.sleep_needed
    if (!sn) return null
    return (
      (sn.baseline_milli || 0) +
      (sn.need_from_recent_strain_milli || 0) +
      (sn.need_from_sleep_debt_milli || 0)
    )
  })

  function formatDuration(ms: number) {
    const hours = Math.floor(ms / (1000 * 60 * 60))
    const minutes = Math.floor((ms % (1000 * 60 * 60)) / (1000 * 60))
    return `${hours}h ${minutes}m`
  }

  function getScoreColor(score: number): string {
    if (score >= 85) return 'success'
    if (score >= 70) return 'primary'
    return 'error'
  }

  function getScoreTextColor(score: number): string {
    if (score >= 85) return 'text-success'
    if (score >= 70) return 'text-info'
    return 'text-error'
  }
</script>
