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
    ride: 'text-white bg-[#3d8f68]',
    run: 'text-white bg-[#cb6a33]',
    water: 'text-white bg-[#4a7dc9]',
    strength: 'text-white bg-[#7f66c2]',
    outdoor: 'text-white bg-[#3d8686]',
    mind: 'text-white bg-[#b85a86]',
    neutral: 'text-white bg-zinc-500'
  }
  const COLOR: Record<WorkoutTone, string> = {
    ride: 'text-[#3d8f68] dark:text-[#6cbd96]',
    run: 'text-[#cb6a33] dark:text-[#e69a68]',
    water: 'text-[#4a7dc9] dark:text-[#85a9de]',
    strength: 'text-[#7f66c2] dark:text-[#b3a3e6]',
    outdoor: 'text-[#3d8686] dark:text-[#6dbdb8]',
    mind: 'text-[#b85a86] dark:text-[#dd93b8]',
    neutral: 'text-muted'
  }
  const PLANNED: Record<WorkoutTone, string> = {
    ride: `bg-[#3d8f68]/15 ${COLOR.ride}`,
    run: `bg-[#cb6a33]/15 ${COLOR.run}`,
    water: `bg-[#4a7dc9]/15 ${COLOR.water}`,
    strength: `bg-[#7f66c2]/15 ${COLOR.strength}`,
    outdoor: `bg-[#3d8686]/15 ${COLOR.outdoor}`,
    mind: `bg-[#b85a86]/15 ${COLOR.mind}`,
    neutral: 'bg-elevated text-muted'
  }
</script>
