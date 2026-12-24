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

  // White on each of these reaches 3:1, the minimum for icons.
  const TONE: Record<WorkoutTone, string> = {
    ride: 'text-white bg-[#0a9150]',
    run: 'text-white bg-[#e2570f]',
    water: 'text-white bg-[#1f6feb]',
    strength: 'text-white bg-[#7c4ddb]',
    outdoor: 'text-white bg-[#0f8a8a]',
    mind: 'text-white bg-[#c93a7a]',
    neutral: 'text-white bg-zinc-500'
  }
  const COLOR: Record<WorkoutTone, string> = {
    ride: 'text-[#0a9150] dark:text-[#34d17f]',
    run: 'text-[#e2570f] dark:text-[#ff8a3d]',
    water: 'text-[#1f6feb] dark:text-[#5b9dff]',
    strength: 'text-[#7c4ddb] dark:text-[#a98bff]',
    outdoor: 'text-[#0f8a8a] dark:text-[#2dd4bf]',
    mind: 'text-[#c93a7a] dark:text-[#f472b6]',
    neutral: 'text-muted'
  }
  const PLANNED: Record<WorkoutTone, string> = {
    ride: `bg-[#0a9150]/15 ${COLOR.ride}`,
    run: `bg-[#e2570f]/15 ${COLOR.run}`,
    water: `bg-[#1f6feb]/15 ${COLOR.water}`,
    strength: `bg-[#7c4ddb]/15 ${COLOR.strength}`,
    outdoor: `bg-[#0f8a8a]/15 ${COLOR.outdoor}`,
    mind: `bg-[#c93a7a]/15 ${COLOR.mind}`,
    neutral: 'bg-elevated text-muted'
  }
</script>
