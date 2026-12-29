<template>
  <div>
    <template
      v-for="(window, index) in filteredWindows"
      :key="`${window.type}-${window.startTime}-${index}`"
    >
      <template v-if="window.type === 'WORKOUT_EVENT'">
        <NutritionWorkoutEventCard
          v-for="workout in window.workouts"
          :key="workout.id"
          :workout="workout"
          :start-time="window.startTime"
          :fuel-state="fuelState"
          :is-gut-session="isGutEvent(workout)"
          :compact="compact"
        />
      </template>

      <NutritionWindowBlock
        v-else
        :type="window.type"
        :title="windowName(window)"
        :start-time="window.startTime"
        :end-time="window.endTime"
        :untimed="isUntimed(window)"
        :target-carbs="window.targetCarbs"
        :target-protein="window.targetProtein"
        :target-fat="window.targetFat"
        :target-fluid="window.targetFluid"
        :target-sodium="window.targetSodium"
        :items="window.items"
        :supplements="window.supplements"
        :meals="window.meals"
        :is-locked="isLocked"
        :compact="compact"
        :fuel-state="fuelState"
        :is-gut-session="isGutWindow(window)"
        :settings="chartSettings"
        :dietary-constraints="dietaryConstraints ?? null"
        @add="$emit('add', { ...$event, startTime: slotStart(window) })"
        @add-ai="$emit('addAi', $event)"
        @edit="$emit('edit', $event)"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
  import {
    hasMissingPlannedWorkoutStartTime,
    isGutTrainingSession,
    type FuelingTimelineWindow
  } from '~/utils/nutrition-timeline'

  const { windowName } = useFuelingWindowName()

  const props = defineProps<{
    windows: FuelingTimelineWindow[]
    isLocked?: boolean
    /** The state the day was calculated with. */
    fuelState?: number
    /** Only name, time and amount per window, for a page where the day is one of several things. */
    compact?: boolean
    /** Chart display options, not the athlete's nutrition settings. */
    settings?: any
    /** Nutrition settings, for the dietary filter on suggested foods. Null when not loaded. */
    dietaryConstraints?: any
  }>()

  defineEmits(['add', 'addAi', 'edit'])

  /** When a slot begins. The time between slots of a day without a plan has no time of its own. */
  function slotStart(window: FuelingTimelineWindow & { slotName?: string }) {
    return window.type !== 'DAILY_BASE' || window.slotName ? window.startTime : undefined
  }

  const chartSettings = computed(() => ({
    sortLatestFirst: false,
    hideEmptyWindows: false,
    hideHydration: false,
    hidePastSuggestions: true,
    showSupplements: true,
    mergeWindows: true,
    ...props.settings
  }))

  const filteredWindows = computed(() => {
    const windows = chartSettings.value.hideEmptyWindows
      ? props.windows.filter((w) => {
          // "Empty" means nothing to show, not merely nothing logged yet. Baseline windows now
          // carry the bulk of a day's carbohydrate target, and a window asking for 70g is the most
          // actionable thing on the timeline even before anything is eaten against it.
          const hasTarget =
            Number(w.targetCarbs || 0) > 0 ||
            Number(w.targetProtein || 0) > 0 ||
            Number(w.targetFat || 0) > 0
          if (w.type === 'DAILY_BASE' && w.items.length === 0 && !hasTarget) return false
          return true
        })
      : props.windows

    return [...windows].sort((a, b) => {
      const direction = chartSettings.value.sortLatestFirst ? -1 : 1
      return (a.startTime.getTime() - b.startTime.getTime()) * direction
    })
  })

  function isGutWindow(window: FuelingTimelineWindow) {
    return (window.workouts ?? []).some((workout) =>
      isGutTrainingSession(workout, window.targetCarbs)
    )
  }

  function isGutEvent(workout: any) {
    return props.windows.some(
      (window) =>
        window.type === 'INTRA_WORKOUT' &&
        window.workouts?.some(({ id }) => id === workout.id) &&
        isGutTrainingSession(workout, window.targetCarbs)
    )
  }

  function isUntimed(window: any): boolean {
    return (
      /^(PRE|INTRA|POST)_WORKOUT$/.test(window.type) &&
      hasMissingPlannedWorkoutStartTime(window.workout)
    )
  }
</script>
