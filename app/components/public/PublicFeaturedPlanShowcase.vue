<template>
  <div class="space-y-8">
    <article
      v-for="plan in plans"
      :key="plan.id"
      class="rounded-xl border border-default bg-default"
    >
      <div
        class="flex flex-col gap-6 border-b border-default p-5 @2xl:p-8 @4xl:flex-row @4xl:items-start @4xl:justify-between"
      >
        <div class="max-w-3xl min-w-0">
          <h3 class="text-2xl font-semibold tracking-tight break-words text-highlighted">
            {{ plan.name }}
          </h3>
          <p class="mt-2 font-medium text-muted">{{ planFacts(plan) }}</p>
          <p
            v-if="plan.publicHeadline || plan.publicDescription"
            class="mt-4 text-lg break-words text-default"
          >
            {{ plan.publicHeadline || plan.publicDescription }}
          </p>
          <div v-if="plan.coachNote" class="mt-5 rounded-lg bg-muted p-4">
            <h4 class="text-sm font-semibold text-highlighted">{{ t('pp_coach_note') }}</h4>
            <p class="mt-1 break-words whitespace-pre-wrap text-default">{{ plan.coachNote }}</p>
          </div>
          <p v-if="plan.methodology" class="mt-4 line-clamp-3 text-muted">
            {{ plan.methodology }}
          </p>
        </div>
        <UButton
          :to="buildPublicPlanPath(plan)"
          size="xl"
          class="min-h-12 shrink-0 self-start px-6"
        >
          {{ t('pp_view_full_plan') }}
        </UButton>
      </div>

      <div v-if="plan.sampleWeeks?.length" class="border-b border-default p-5 @2xl:p-8">
        <div class="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h4 class="text-xl font-semibold text-highlighted">
            {{ t('pp_sample_workouts_week', { number: selectedWeek(plan)?.weekNumber || '' }) }}
          </h4>
          <p class="text-muted">
            {{
              [
                selectedWeek(plan)?.blockName,
                selectedWeek(plan)?.focus,
                t('pp_active_sessions', {
                  count:
                    selectedWeek(plan)?.workouts?.filter((workout: any) => workout.durationSec > 0)
                      .length || 0
                })
              ]
                .filter(Boolean)
                .join(' · ')
            }}
          </p>
        </div>

        <div v-if="plan.sampleWeeks.length > 1" class="mt-5 flex flex-wrap gap-2">
          <UButton
            v-for="week in plan.sampleWeeks"
            :key="week.id"
            color="neutral"
            :variant="selectedWeekIdMap[plan.id] === week.id ? 'solid' : 'outline'"
            :aria-pressed="selectedWeekIdMap[plan.id] === week.id"
            class="min-h-11 px-4"
            @click="
              () => {
                selectedWeekIdMap[plan.id] = week.id
              }
            "
          >
            {{ t('pp_week_number', { number: week.weekNumber }) }}
          </UButton>
        </div>

        <div class="mt-5 grid grid-cols-7 gap-1 @2xl:gap-2">
          <button
            v-for="day in buildDayPreview(selectedWeek(plan))"
            :key="`${plan.id}-${day.dayIndex}`"
            type="button"
            class="flex min-w-0 flex-col items-center gap-2 rounded-lg border px-1 py-3 text-sm font-medium"
            :class="
              selectedDayMap[plan.id] === day.dayIndex
                ? 'border-primary text-highlighted'
                : 'border-default text-muted hover:border-accented'
            "
            :aria-pressed="selectedDayMap[plan.id] === day.dayIndex"
            @click="
              () => {
                selectedDayMap[plan.id] = day.dayIndex
              }
            "
          >
            {{ day.label }}
            <span
              class="size-2.5 rounded-full"
              :class="day.workout ? 'bg-primary' : 'border border-accented'"
            />
          </button>
        </div>

        <div class="mt-4 min-h-14">
          <div v-if="selectedWorkout(plan)" class="flex items-center gap-4">
            <UiSportIcon :type="selectedWorkout(plan)?.type" size="lg" />
            <div class="min-w-0">
              <p class="text-lg font-semibold break-words text-highlighted">
                {{ selectedWorkout(plan)?.title }}
              </p>
              <p class="text-muted">{{ workoutFacts(selectedWorkout(plan)) }}</p>
            </div>
          </div>
          <template v-else>
            <p class="text-lg font-semibold text-highlighted">{{ t('pp_recovery_day') }}</p>
            <p class="text-muted">{{ t('pp_recovery_day_desc') }}</p>
          </template>
        </div>
      </div>

      <div class="p-5 @2xl:p-8">
        <h4 class="text-xl font-semibold text-highlighted">{{ t('pp_stats') }}</h4>
        <dl class="mt-4 grid gap-x-8 gap-y-3 @2xl:grid-cols-3">
          <div
            v-for="stat in planStats(plan)"
            :key="stat.label"
            class="flex items-baseline justify-between gap-4 border-t border-default pt-3 @2xl:block"
          >
            <dt class="text-sm font-medium text-muted">{{ stat.label }}</dt>
            <dd class="text-2xl font-semibold text-highlighted tabular-nums">{{ stat.value }}</dd>
          </div>
        </dl>

        <div class="mt-8 grid gap-10 @4xl:grid-cols-2 @4xl:gap-16">
          <div v-if="plan.stats?.activityBreakdown?.length" class="min-w-0">
            <table class="w-full text-left">
              <thead class="text-sm text-muted">
                <tr>
                  <th class="pb-2 font-medium">{{ t('pp_workouts_per_week') }}</th>
                  <th class="pb-2 text-right font-medium">{{ t('pp_longest_workout') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="item in plan.stats.activityBreakdown"
                  :key="item.type"
                  class="border-t border-default"
                >
                  <td class="py-3">
                    <div class="flex items-center gap-3">
                      <UiSportIcon :type="item.type" size="sm" />
                      <span class="font-medium text-highlighted">
                        {{ formatNumber(item.averageCountPerWeek) }} ×
                        {{ activityTypeLabel(item.type) || t('pp_workout') }}
                      </span>
                    </div>
                  </td>
                  <td class="py-3 text-right font-medium text-highlighted tabular-nums">
                    {{ item.longestWorkoutSec ? formatDuration(item.longestWorkoutSec) : '–' }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div v-if="plan.stats?.weeklyDurations?.length" class="min-w-0">
            <h5 class="text-sm font-medium text-muted">{{ t('pp_hours_by_week') }}</h5>
            <div class="mt-3 flex h-40 items-stretch gap-1">
              <div
                v-for="(week, index) in plan.stats.weeklyDurations"
                :key="`${plan.id}-chart-${week.weekNumber}`"
                class="flex min-w-0 flex-1 flex-col gap-1.5"
                :title="`${t('pp_week_number', { number: week.weekNumber })}: ${formatDuration(week.durationHours * 3600)}`"
              >
                <div class="flex min-h-0 flex-1 items-end border-b border-accented">
                  <div
                    class="w-full rounded-t-sm bg-primary"
                    :style="{
                      height: `${chartHeight(week.durationHours, plan.stats.weeklyDurations)}%`
                    }"
                  />
                </div>
                <span class="h-4 text-center text-xs text-muted tabular-nums">{{
                  showsWeekNumber(Number(index), plan.stats.weeklyDurations.length)
                    ? week.weekNumber
                    : ''
                }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </article>
  </div>
</template>

<script setup lang="ts">
  import { useTolgee, useTranslate } from '@tolgee/vue'
  import { computed, reactive, watchEffect } from 'vue'
  import { buildPublicPlanPath } from '#shared/public-plans'

  const { t } = useTranslate('public-coach')

  const { plans } = defineProps<{
    plans: any[]
  }>()

  const { formatDuration } = useFormat()
  const tolgee = useTolgee(['language'])
  const { enumLabel, activityTypeLabel } = useEnumLabel()

  const selectedWeekIdMap = reactive<Record<string, string>>({})
  const selectedDayMap = reactive<Record<string, number>>({})

  watchEffect(() => {
    for (const plan of plans || []) {
      if (
        !selectedWeekIdMap[plan.id] &&
        (plan.highlightedSampleWeekId || plan.sampleWeeks?.[0]?.id)
      ) {
        selectedWeekIdMap[plan.id] = plan.highlightedSampleWeekId || plan.sampleWeeks[0].id
      }
      const week =
        plan.sampleWeeks?.find((entry: any) => entry.id === selectedWeekIdMap[plan.id]) ||
        plan.sampleWeeks?.[0]
      if (week && selectedDayMap[plan.id] === undefined) {
        selectedDayMap[plan.id] = week.workouts?.[0]?.dayIndex ?? 0
      }
    }
  })

  function formatNumber(value: number) {
    return (value || 0).toLocaleString(tolgee.value.getLanguage() || 'en', {
      maximumFractionDigits: 1
    })
  }

  function planFacts(plan: any) {
    return [
      enumLabel(plan.primarySport) || t.value('pp_plan'),
      enumLabel(plan.skillLevel),
      plan.lengthWeeks
        ? t.value('pp_weeks_count', { count: plan.lengthWeeks })
        : t.value('pp_flexible_weeks')
    ]
      .filter(Boolean)
      .join(' · ')
  }

  function workoutFacts(workout: any) {
    return [
      dayLabel(workout.dayIndex),
      activityTypeLabel(workout.type) || t.value('pp_workout'),
      workout.durationSec ? formatDuration(workout.durationSec) : null,
      workout.tss ? `${Math.round(workout.tss)} TSS` : null
    ]
      .filter(Boolean)
      .join(' · ')
  }

  function planStats(plan: any) {
    const stats = plan.stats || {}
    return [
      { label: t.value('pp_sessions_per_week'), value: formatNumber(stats.workoutsPerWeek) },
      {
        label: t.value('pp_weekly_average_short'),
        value: formatDuration(stats.weeklyAverageDurationSec || 0)
      },
      {
        label: t.value('pp_longest_workout_short'),
        value: stats.longestWorkoutSec ? formatDuration(stats.longestWorkoutSec) : '–'
      }
    ]
  }

  /** Long plans number every fourth week, because the bars are narrower than the numbers. */
  function showsWeekNumber(index: number, count: number) {
    return count <= 16 || index % 4 === 0
  }

  function selectedWeek(plan: any) {
    return (
      plan.sampleWeeks?.find((week: any) => week.id === selectedWeekIdMap[plan.id]) ||
      plan.sampleWeeks?.[0] ||
      null
    )
  }

  function selectedWorkout(plan: any) {
    const week = selectedWeek(plan)
    return (
      week?.workouts?.find((workout: any) => workout.dayIndex === selectedDayMap[plan.id]) || null
    )
  }

  function buildDayPreview(week: any) {
    const dayNames = [
      t.value('pp_mon'),
      t.value('pp_tue'),
      t.value('pp_wed'),
      t.value('pp_thu'),
      t.value('pp_fri'),
      t.value('pp_sat'),
      t.value('pp_sun')
    ]
    return dayNames.map((label, index) => ({
      label,
      dayIndex: index,
      workout: week?.workouts?.find((item: any) => item.dayIndex === index) || null
    }))
  }

  function dayLabel(dayIndex?: number | null) {
    const dayNames = [
      t.value('pp_monday'),
      t.value('pp_tuesday'),
      t.value('pp_wednesday'),
      t.value('pp_thursday'),
      t.value('pp_friday'),
      t.value('pp_saturday'),
      t.value('pp_sunday')
    ]
    return typeof dayIndex === 'number' ? dayNames[dayIndex] : t.value('pp_day')
  }

  function chartHeight(value: number, weeklyDurations: Array<{ durationHours: number }>) {
    const max = Math.max(...weeklyDurations.map((week) => week.durationHours), 1)
    return Math.max(8, Math.round((value / max) * 100))
  }
</script>
