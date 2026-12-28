<template>
  <div class="space-y-4 sm:space-y-6">
    <p v-if="analysis.data_cutoff" class="px-4 sm:px-0 text-sm text-toned">
      {{
        tr(
          'data_cutoff_note',
          'Includes activities received up to {time}. Later ones are not in this report.',
          { time: formatDateTime(analysis.data_cutoff, 'MMM d, h:mm a') }
        )
      }}
    </p>

    <UCard v-if="nutritionSummary.length" :ui="mobileListCardUi">
      <template #header>
        <h2 class="text-base font-semibold text-highlighted">
          {{ tr('nutrition_averages', 'Daily nutrition averages') }}
        </h2>
      </template>
      <ul class="grid gap-2 sm:grid-cols-2 tabular-nums">
        <li v-for="line in nutritionSummary" :key="line">{{ line }}</li>
      </ul>
    </UCard>

    <template v-if="analysis.type !== 'athlete_profile'">
      <UCard v-for="section in analysis.sections" :key="section.title" :ui="mobileListCardUi">
        <template #header>
          <div class="flex items-center justify-between">
            <h2 class="text-base font-semibold text-highlighted">{{ section.title }}</h2>
            <UBadge
              v-if="section.status_label"
              color="neutral"
              :class="getStatusBadgeClass(section.status)"
              variant="subtle"
              size="lg"
            >
              {{ section.status_label }}
            </UBadge>
          </div>
        </template>

        <div class="space-y-3">
          <div v-for="(point, idx) in section.analysis_points" :key="idx" class="flex gap-3">
            <UIcon name="i-ph-caret-right-bold" class="w-5 h-5 text-primary mt-0.5 flex-shrink-0" />
            <p class="text-default">{{ point }}</p>
          </div>
        </div>
      </UCard>
    </template>

    <!-- Recommendations -->
    <UCard v-if="analysis.recommendations?.length" :ui="mobileListCardUi">
      <template #header>
        <h2 class="text-base font-semibold text-highlighted flex items-center gap-2">
          <UIcon name="i-ph-lightbulb-bold" class="w-6 h-6" />
          {{ tr('recommendations', 'Recommendations') }}
        </h2>
      </template>

      <div class="space-y-4">
        <div
          v-for="rec in analysis.recommendations"
          :key="rec.title"
          class="border-l-4 pl-4"
          :class="getPriorityBorderClass(rec.priority)"
        >
          <div class="flex items-start justify-between gap-4 mb-2">
            <h3 class="text-sm font-semibold text-highlighted">{{ rec.title }}</h3>
            <UBadge :color="getPriorityBadgeColor(rec.priority) as any" variant="subtle">
              {{
                upperFirst(
                  tr('priority_badge', '{priority} priority', {
                    priority: priorityLabel(rec.priority)
                  })
                )
              }}
            </UBadge>
          </div>
          <p class="text-default">{{ rec.description }}</p>
        </div>
      </div>
    </UCard>

    <!-- Metrics Summary -->
    <UCard v-if="analysis.metrics_summary" :ui="mobileListCardUi">
      <template #header>
        <h2 class="text-base font-semibold text-highlighted">
          {{ tr('metrics_summary', 'Metrics Summary') }}
        </h2>
      </template>

      <div class="grid grid-cols-2 md:grid-cols-3 gap-4">
        <div v-if="analysis.metrics_summary.total_duration_minutes != null" class="text-center">
          <div class="text-2xl font-semibold text-primary">
            {{ formatNumber(analysis.metrics_summary.total_duration_minutes) }}
          </div>
          <div class="text-sm text-toned mt-1">
            {{ tr('minutes', 'Minutes') }}
          </div>
        </div>

        <div v-if="analysis.metrics_summary.total_tss != null" class="text-center">
          <div class="text-2xl font-semibold text-primary">
            {{ formatNumber(analysis.metrics_summary.total_tss) }}
          </div>
          <div class="text-sm text-toned mt-1">
            {{ tr('total_tss', 'Total TSS') }}
          </div>
        </div>

        <div v-if="analysis.metrics_summary.avg_power" class="text-center">
          <div class="text-2xl font-semibold text-primary">
            {{ Math.round(analysis.metrics_summary.avg_power) }} W
          </div>
          <div class="text-sm text-toned mt-1">
            {{ tr('avg_power', 'Avg Power') }}
          </div>
        </div>

        <div v-if="analysis.metrics_summary.avg_heart_rate" class="text-center">
          <div class="text-2xl font-semibold text-primary">
            {{ Math.round(analysis.metrics_summary.avg_heart_rate) }}
          </div>
          <div class="text-sm text-toned mt-1">
            {{ tr('avg_hr', 'Avg HR') }}
          </div>
        </div>

        <div v-if="analysis.metrics_summary.total_distance_km != null" class="text-center">
          <div class="text-2xl font-semibold text-primary">
            {{ formatDistance(analysis.metrics_summary.total_distance_km * 1000) }}
          </div>
          <div class="text-sm text-toned mt-1">
            {{ tr('distance', 'Distance') }}
          </div>
        </div>

        <div v-if="analysis.metrics_summary.total_calories != null" class="text-center">
          <div class="text-2xl font-semibold text-primary">
            {{ formatNumber(analysis.metrics_summary.total_calories) }}
          </div>
          <div class="text-sm text-toned mt-1">
            {{ tr('total_calories', 'Total calories') }}
          </div>
        </div>

        <div v-if="analysis.metrics_summary.avg_protein_g != null" class="text-center">
          <div class="text-2xl font-semibold text-primary">
            {{ formatNumber(analysis.metrics_summary.avg_protein_g) }} g
          </div>
          <div class="text-sm text-toned mt-1">
            {{ tr('avg_protein', 'Avg protein') }}
          </div>
        </div>

        <div v-if="analysis.metrics_summary.avg_carbs_g != null" class="text-center">
          <div class="text-2xl font-semibold text-primary">
            {{ formatNumber(analysis.metrics_summary.avg_carbs_g) }} g
          </div>
          <div class="text-sm text-toned mt-1">
            {{ tr('avg_carbs', 'Avg carbs') }}
          </div>
        </div>

        <div v-if="analysis.metrics_summary.avg_fat_g != null" class="text-center">
          <div class="text-2xl font-semibold text-primary">
            {{ formatNumber(analysis.metrics_summary.avg_fat_g) }} g
          </div>
          <div class="text-sm text-toned mt-1">
            {{ tr('avg_fat', 'Avg fat') }}
          </div>
        </div>
      </div>
    </UCard>
  </div>
</template>

<script setup lang="ts">
  import { formatDistance as formatDist } from '~/utils/metrics'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'
  import { getAnalysisStatusClass } from '~/utils/analysis-status'

  /** The structured text of a report: its sections, recommendations and figures. */
  const props = defineProps<{
    analysis: any
    /** Those of the athlete, on a page whose visitor is somebody else. */
    distanceUnits?: string | null
  }>()

  const userStore = useUserStore()
  const { formatDateTime } = useFormat()
  const { tr } = useReportI18n()

  function formatDistance(meters: number): string {
    return formatDist(
      meters,
      props.distanceUnits || userStore.profile?.distanceUnits || 'Kilometers'
    )
  }

  const nutritionSummary = computed(() => {
    const summary = props.analysis?.nutrition_summary
    if (!summary) return []
    const fields = [
      ['avg_calories', 'nutrition_calories', '{value} cal'],
      ['avg_protein', 'nutrition_protein', '{value} g protein'],
      ['avg_carbs', 'nutrition_carbs', '{value} g carbs'],
      ['avg_fat', 'nutrition_fat', '{value} g fat'],
      ['avg_fiber', 'nutrition_fiber', '{value} g fiber'],
      ['calories_vs_goal_pct', 'nutrition_calorie_goal', '{value}% of calorie goal'],
      ['protein_vs_goal_pct', 'nutrition_protein_goal', '{value}% of protein goal'],
      ['consistency_score', 'nutrition_consistency', 'Consistency score: {value}']
    ] as const
    return fields
      .filter(([field]) => Number.isFinite(summary[field]))
      .map(([field, key, label]) =>
        tr(key, label, { value: formatNumber(summary[field], 1, { trimZeros: true }) })
      )
  })

  const getStatusBadgeClass = (status?: string | null) => getAnalysisStatusClass(status)

  const priorityLabel = (priority: string) => {
    const labels: Record<string, string> = {
      high: tr('priority_high', 'high'),
      medium: tr('priority_medium', 'medium'),
      low: tr('priority_low', 'low')
    }
    return labels[priority] || priority
  }

  const getPriorityBadgeColor = (priority: string) => {
    const colors: Record<string, string> = {
      high: 'error',
      medium: 'warning',
      low: 'success'
    }
    return colors[priority] || 'neutral'
  }

  const getPriorityBorderClass = (priority: string) => {
    const classes: Record<string, string> = {
      high: 'border-error',
      medium: 'border-warning',
      low: 'border-success'
    }
    return classes[priority] || 'border-accented'
  }
</script>
