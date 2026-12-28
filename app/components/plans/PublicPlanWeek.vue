<script setup lang="ts">
  import { useTolgee, useTranslate } from '@tolgee/vue'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import { publicPlanDay } from './publicPlanDay'
  import { publicPlanDuration } from './publicPlanDuration'

  /** One week of a public plan: seven columns on a wide screen, seven rows on a phone. */
  const props = defineProps<{ week: any }>()

  const { t } = useTranslate('plans')
  const tolgee = useTolgee(['language'])
  const { formatLocalizedDate } = useLocalizedDate()

  // Monday first; 2024-01-01 was a Monday
  const dayName = (index: number) =>
    formatLocalizedDate(new Date(Date.UTC(2024, 0, 1 + index)), {
      weekday: 'short',
      timeZone: 'UTC'
    })

  const days = computed(() => {
    const workouts: any[] = props.week.workouts || []
    const inWeek = (index: unknown) => [0, 1, 2, 3, 4, 5, 6].includes(index as number)
    const list = Array.from({ length: 7 }, (_, index) => ({
      name: dayName(index),
      workouts: workouts.filter((workout) => publicPlanDay(workout) === index)
    }))
    const other = workouts.filter((workout) => !inWeek(publicPlanDay(workout)))
    return other.length ? [...list, { name: t.value('public_day'), workouts: other }] : list
  })

  const hasStructure = (workout: any) =>
    ['steps', 'blocks', 'exercises'].some((key) => workout.structuredWorkout?.[key]?.length)
  const weekHasStructure = computed(() => (props.week.workouts || []).some(hasStructure))

  const load = (workout: any) =>
    [
      workout.durationSec &&
        publicPlanDuration(tolgee.value.getLanguage() || 'en', workout.durationSec),
      workout.tss && `${Math.round(workout.tss)} TSS`
    ]
      .filter(Boolean)
      .join(' · ')
</script>

<template>
  <ol class="lg:grid lg:auto-cols-fr lg:grid-flow-col lg:gap-x-4">
    <li
      v-for="day in days"
      :key="day.name"
      class="flex gap-3 border-t border-default py-3 lg:block lg:min-w-0 lg:py-4"
    >
      <h4 class="w-9 shrink-0 text-sm font-semibold text-highlighted lg:w-auto">
        {{ day.name }}
      </h4>
      <p v-if="!day.workouts.length" class="text-sm text-muted lg:mt-3">
        {{ t('public_rest') }}
      </p>
      <ul v-else class="min-w-0 flex-1 space-y-4 lg:mt-3">
        <li
          v-for="workout in day.workouts"
          :key="workout.id"
          class="flex items-center gap-2 sm:gap-3 lg:block"
        >
          <div
            v-if="weekHasStructure"
            class="order-last h-10 w-14 shrink-0 sm:w-20 lg:mb-3 lg:h-14 lg:w-full"
          >
            <MiniWorkoutChart
              v-if="hasStructure(workout)"
              :workout="workout"
              :sport-settings="workout.chartThresholds"
              class="h-full! w-full!"
              aria-hidden="true"
            />
          </div>
          <UiSportIcon :type="workout.type" size="xs" class="shrink-0 lg:mb-2" />
          <div class="min-w-0 flex-1">
            <p class="text-sm font-semibold text-highlighted [overflow-wrap:anywhere]">
              {{ workout.title }}
            </p>
            <p v-if="load(workout)" class="mt-0.5 text-sm text-muted tabular-nums">
              {{ load(workout) }}
            </p>
          </div>
        </li>
      </ul>
    </li>
  </ol>
</template>
