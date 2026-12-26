<template>
  <div class="space-y-8">
    <!-- Averages -->
    <dl class="grid grid-cols-2 gap-x-4 gap-y-5">
      <div v-for="stat in enhancedStats" :key="stat.label">
        <dt class="text-sm text-muted">{{ stat.label }}</dt>
        <dd class="text-lg font-semibold tabular-nums text-highlighted">{{ stat.value }}</dd>
      </div>
    </dl>

    <!-- Discipline Distribution -->
    <section v-if="distribution.length" class="space-y-4">
      <h3 class="text-sm font-semibold text-highlighted">
        {{ t('architect_discipline_mix') }}
      </h3>
      <div class="space-y-3">
        <div v-for="item in distribution" :key="item.label" class="space-y-1.5">
          <div class="flex items-center justify-between gap-2 text-xs font-semibold">
            <span class="text-highlighted">{{ activityLabel(item.label) }}</span>
            <span class="text-muted">{{ item.percentage }}%</span>
          </div>
          <UProgress
            :aria-label="activityLabel(item.label)"
            :model-value="item.percentage"
            color="neutral"
            size="xs"
          />
        </div>
      </div>
    </section>

    <!-- Coach Notes (Private) -->
    <section class="space-y-3">
      <div class="flex items-center justify-between">
        <h3 class="text-sm font-semibold text-highlighted">
          {{ t('architect_coach_notes') }}
        </h3>
        <UBadge color="neutral" variant="soft" size="sm">{{ t('library_private') }}</UBadge>
      </div>
      <UTextarea
        v-model="coachNotesModel"
        :aria-label="t('architect_coach_notes')"
        :placeholder="t('architect_coach_placeholder')"
        :rows="6"
        class="w-full"
        @blur="$emit('update:coachNotes', coachNotesModel)"
      />
    </section>

    <!-- Athlete Notes (Visible) -->
    <section class="space-y-3">
      <div class="flex items-center justify-between">
        <h3 class="text-sm font-semibold text-highlighted">
          {{ t('architect_athlete_notes') }}
        </h3>
        <UBadge color="primary" variant="soft" size="sm">{{ t('architect_visible') }}</UBadge>
      </div>
      <UTextarea
        v-model="athleteNotesModel"
        :aria-label="t('architect_athlete_notes')"
        :placeholder="t('architect_athlete_placeholder')"
        :rows="6"
        class="w-full"
        @blur="$emit('update:athleteNotes', athleteNotesModel)"
      />
    </section>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('plans')
  const { formatDuration } = useFormat()
  const props = defineProps<{
    coachNotes: string
    athleteNotes: string
    stats: {
      totalWeeks: number
      totalWorkouts: number
      avgWeeklyMinutes: number
      avgWeeklyTss: number
      workoutDensity: number
      disciplineBreakdown: Record<string, number>
    }
  }>()

  const emit = defineEmits<{
    'update:coachNotes': [value: string]
    'update:athleteNotes': [value: string]
  }>()

  const coachNotesModel = ref(props.coachNotes)
  const athleteNotesModel = ref(props.athleteNotes)

  watch(
    () => props.coachNotes,
    (val) => {
      coachNotesModel.value = val
    }
  )
  watch(
    () => props.athleteNotes,
    (val) => {
      athleteNotesModel.value = val
    }
  )

  const enhancedStats = computed(() => [
    {
      label: t.value('architect_avg_workouts'),
      value: formatNumber(props.stats.workoutDensity, 1)
    },
    {
      label: t.value('architect_avg_volume'),
      value: formatDuration(Math.round(props.stats.avgWeeklyMinutes) * 60)
    },
    {
      label: t.value('architect_avg_load'),
      value: `${formatNumber(props.stats.avgWeeklyTss)} TSS`
    },
    {
      label: t.value('architect_total_span'),
      value: t.value('architect_weeks_lower', { count: props.stats.totalWeeks })
    }
  ])

  function activityLabel(label: string) {
    const keys: Record<string, string> = {
      Run: 'activity_run',
      Ride: 'activity_ride',
      Gym: 'activity_gym',
      'Rest/Recovery': 'activity_rest',
      Notes: 'activity_notes',
      Other: 'activity_other'
    }
    const key = keys[label]
    return key ? t.value(key) : label
  }

  const distribution = computed(() => {
    const total = Object.values(props.stats.disciplineBreakdown).reduce((a, b) => a + b, 0)
    if (!total) return []

    const colorMap: Record<string, any> = {
      Run: 'success',
      Ride: 'info',
      Gym: 'secondary',
      'Rest/Recovery': 'warning',
      Other: 'neutral'
    }

    return Object.entries(props.stats.disciplineBreakdown)
      .map(([label, count]) => ({
        label,
        count,
        percentage: Math.round((count / total) * 100),
        color: colorMap[label] || 'neutral'
      }))
      .filter((item) => item.count > 0)
      .sort((a, b) => b.percentage - a.percentage)
  })
</script>
