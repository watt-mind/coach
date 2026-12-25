<template>
  <span
    class="relative inline-flex shrink-0 items-center justify-center"
    :class="[TILE[size], planned ? PLANNED[getWorkoutTone(type)] : TONE[getWorkoutTone(type)]]"
    aria-hidden="true"
  >
    <UIcon :name="getWorkoutIcon(type)" :class="GLYPH[size]" />
    <span
      v-if="badge && size !== 'xs'"
      class="absolute -bottom-1 -right-1 flex items-center justify-center rounded-full bg-default"
      :class="[COLOR[getWorkoutTone(type)], size === 'sm' ? 'size-3' : 'size-4']"
    >
      <UIcon :name="badge" :class="size === 'sm' ? 'size-2' : 'size-3'" />
    </span>
  </span>
</template>

<script setup lang="ts">
  import {
    getWorkoutBadgeIcon,
    getWorkoutIcon,
    getWorkoutTone,
    type WorkoutTone
  } from '~/utils/activity-types'

  /** The sport of a workout as a colored tile. The sport's name stands next to it as text. */
  const props = withDefaults(
    defineProps<{
      type?: string | null
      size?: 'xs' | 'sm' | 'md' | 'lg'
      /** Tinted instead of solid, where planned and finished workouts stand together. */
      planned?: boolean
    }>(),
    { type: undefined, size: 'md' }
  )

  const badge = computed(() => getWorkoutBadgeIcon(props.type))

  const TILE = {
    xs: 'size-4 rounded',
    sm: 'size-6 rounded-md',
    md: 'size-9 rounded-lg',
    lg: 'size-11 rounded-xl'
  }
  const GLYPH = { xs: 'size-3', sm: 'size-4', md: 'size-6', lg: 'size-7' }

  // The values are in shared/colors/tokens.json: `sport` under white, `sportGlyph` on a card or tint.
  const TONE: Record<WorkoutTone, string> = {
    ride: 'text-white bg-sport-ride',
    run: 'text-white bg-sport-run',
    water: 'text-white bg-sport-water',
    strength: 'text-white bg-sport-strength',
    outdoor: 'text-white bg-sport-outdoor',
    mind: 'text-white bg-sport-mind',
    neutral: 'text-white bg-sport-neutral'
  }
  const COLOR: Record<WorkoutTone, string> = {
    ride: 'text-sport-ride-glyph',
    run: 'text-sport-run-glyph',
    water: 'text-sport-water-glyph',
    strength: 'text-sport-strength-glyph',
    outdoor: 'text-sport-outdoor-glyph',
    mind: 'text-sport-mind-glyph',
    neutral: 'text-sport-neutral-glyph'
  }
  const PLANNED: Record<WorkoutTone, string> = {
    ride: 'bg-sport-ride/15 text-sport-ride-glyph',
    run: 'bg-sport-run/15 text-sport-run-glyph',
    water: 'bg-sport-water/15 text-sport-water-glyph',
    strength: 'bg-sport-strength/15 text-sport-strength-glyph',
    outdoor: 'bg-sport-outdoor/15 text-sport-outdoor-glyph',
    mind: 'bg-sport-mind/15 text-sport-mind-glyph',
    neutral: 'bg-elevated text-muted'
  }
</script>
