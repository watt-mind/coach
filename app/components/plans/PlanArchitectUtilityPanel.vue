<template>
  <aside
    class="flex min-h-full flex-col overflow-hidden rounded-none border border-default bg-default backdrop-blur sm:rounded-xl"
  >
    <div class="border-b border-default px-4 py-4 sm:px-5">
      <div class="flex items-start justify-between gap-3">
        <div>
          <div class="text-xs font-semibold text-primary">
            {{ t('architect_utility_panel') }}
          </div>
          <h3 class="text-base font-semibold text-highlighted mt-2">
            {{ t('architect_heuristics') }}
          </h3>
          <p class="mt-1 text-xs leading-5 text-muted">
            {{ t('architect_utility_description') }}
          </p>
        </div>
      </div>
    </div>

    <div class="flex-1 overflow-y-auto px-4 py-4 sm:px-5">
      <div class="space-y-8">
        <!-- Blueprint Overview Stats -->
        <section class="space-y-4">
          <div class="text-xs font-medium text-muted">
            {{ t('architect_health_density') }}
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div v-for="stat in enhancedStats" :key="stat.label" class="">
              <div class="text-xs font-medium text-muted">
                {{ stat.label }}
              </div>
              <div class="mt-1.5 text-sm font-semibold text-highlighted">{{ stat.value }}</div>
              <div v-if="stat.subValue" class="mt-0.5 text-2xs text-muted">
                {{ stat.subValue }}
              </div>
            </div>
          </div>
        </section>

        <!-- Discipline Distribution -->
        <section v-if="distribution.length" class="space-y-4">
          <div class="text-xs font-medium text-muted">
            {{ t('architect_discipline_mix') }}
          </div>
          <div class="space-y-3">
            <div v-for="item in distribution" :key="item.label" class="space-y-1.5">
              <div class="flex items-center justify-between gap-2 text-xs font-semibold">
                <span class="text-highlighted">{{ activityLabel(item.label) }}</span>
                <span class="text-muted">{{ item.percentage }}%</span>
              </div>
              <UProgress
                :aria-label="activityLabel(item.label)"
                :model-value="item.percentage"
                :color="item.color"
                size="xs"
              />
            </div>
          </div>
        </section>

        <!-- Coach Notes (Private) -->
        <section class="space-y-3">
          <div class="flex items-center justify-between">
            <div class="text-xs font-medium text-muted">
              {{ t('architect_coach_notes') }}
            </div>
            <UBadge color="neutral" variant="soft" size="sm">{{ t('library_private') }}</UBadge>
          </div>
          <UTextarea
            v-model="coachNotesModel"
            :aria-label="t('architect_coach_notes')"
            :placeholder="t('architect_coach_placeholder')"
            :rows="6"
            variant="soft"
            class="w-full bg-muted"
            @blur="$emit('update:coachNotes', coachNotesModel)"
          />
        </section>

        <!-- Athlete Notes (Visible) -->
        <section class="space-y-3">
          <div class="flex items-center justify-between">
            <div class="text-xs font-medium text-muted">
              {{ t('architect_athlete_notes') }}
            </div>
            <UBadge color="primary" variant="soft" size="sm">{{ t('architect_visible') }}</UBadge>
          </div>
          <UTextarea
            v-model="athleteNotesModel"
            :aria-label="t('architect_athlete_notes')"
            :placeholder="t('architect_athlete_placeholder')"
            :rows="6"
            variant="soft"
            class="w-full bg-muted"
            @blur="$emit('update:athleteNotes', athleteNotesModel)"
          />
        </section>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('plans')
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
      label: t.value('architect_weekly_density'),
      value: t.value('architect_density_value', { value: props.stats.workoutDensity.toFixed(1) }),
      subValue: t.value('architect_avg_workouts')
    },
    {
      label: t.value('architect_avg_volume'),
      value: `${Math.round(props.stats.avgWeeklyMinutes)} min`,
      subValue: t.value('architect_target_duration')
    },
    {
      label: t.value('architect_avg_load'),
      value: `${Math.round(props.stats.avgWeeklyTss)} TSS`,
      subValue: t.value('architect_target_stress')
    },
    {
      label: t.value('architect_total_span'),
      value: t.value('architect_weeks_lower', { count: props.stats.totalWeeks }),
      subValue: t.value('architect_total_workouts', { count: props.stats.totalWorkouts })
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
