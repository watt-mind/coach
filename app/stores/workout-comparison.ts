import { defineStore, skipHydrate } from 'pinia'
import { useStorage } from '@vueuse/core'
import { MAX_COMPARED_WORKOUTS } from '../../shared/workout-comparison'

export interface WorkoutComparisonSnapshot {
  id: string
  title: string
  type?: string | null
  date?: string | Date | null
  athleteName?: string | null
}

function sameIds(left: string[], right: string[]) {
  if (left.length !== right.length) return false
  return left.every((value, index) => value === right[index])
}

function warnAboutLimit() {
  const { t } = useAppTranslate('workout')
  useToast().add({
    title: t('compare_limit_title'),
    description: t('compare_limit_desc', { count: MAX_COMPARED_WORKOUTS }),
    color: 'warning'
  })
}

export const useWorkoutComparisonStore = defineStore('workout-comparison', () => {
  // The server always renders an empty basket, and Pinia would copy that over the stored one when it
  // hydrates. So these refs opt out, and the stored basket is restored once hydration is done.
  const selectedWorkoutIds = skipHydrate(ref<string[]>([]))
  const snapshots = skipHydrate(ref<Record<string, WorkoutComparisonSnapshot>>({}))

  if (import.meta.client) {
    const storedIds = useStorage<string[]>('workout-comparison:selected-ids', [])
    const storedSnapshots = useStorage<Record<string, WorkoutComparisonSnapshot>>(
      'workout-comparison:snapshots',
      {}
    )

    const restore = () => {
      snapshots.value = { ...storedSnapshots.value, ...snapshots.value }
      if (selectedWorkoutIds.value.length === 0) setWorkoutIds(storedIds.value)

      watch(snapshots, (value) => (storedSnapshots.value = value), { immediate: true })
      watch(selectedWorkoutIds, (value) => (storedIds.value = value), { immediate: true })
      // Another tab changed the basket
      watch(storedSnapshots, (value) => (snapshots.value = value))
      watch(storedIds, (value) => (selectedWorkoutIds.value = value))
    }

    const nuxtApp = tryUseNuxtApp()
    if (nuxtApp?.isHydrating) nuxtApp.hooks.hookOnce('app:suspense:resolve', restore)
    else restore()
  }

  const selectedWorkouts = computed(() =>
    selectedWorkoutIds.value
      .map((id) => snapshots.value[id])
      .filter((workout): workout is WorkoutComparisonSnapshot => Boolean(workout))
  )

  const count = computed(() => selectedWorkoutIds.value.length)

  function isSelected(workoutId: string) {
    return selectedWorkoutIds.value.includes(workoutId)
  }

  /** Returns false when the basket is full and the workout stays out. */
  function addWorkout(workout: WorkoutComparisonSnapshot) {
    if (!workout?.id) return false
    if (!isSelected(workout.id) && count.value >= MAX_COMPARED_WORKOUTS) {
      warnAboutLimit()
      return false
    }

    snapshots.value = {
      ...snapshots.value,
      [workout.id]: workout
    }

    if (!selectedWorkoutIds.value.includes(workout.id)) {
      selectedWorkoutIds.value = [...selectedWorkoutIds.value, workout.id]
    }
    return true
  }

  function removeWorkout(workoutId: string) {
    selectedWorkoutIds.value = selectedWorkoutIds.value.filter((id) => id !== workoutId)
  }

  /** Returns false when nothing changed because the basket is full. */
  function toggleWorkout(workout: WorkoutComparisonSnapshot) {
    if (isSelected(workout.id)) {
      removeWorkout(workout.id)
      return true
    }

    return addWorkout(workout)
  }

  function replaceWorkouts(workouts: WorkoutComparisonSnapshot[]) {
    const nextSnapshots = { ...snapshots.value }
    workouts.forEach((workout) => {
      if (workout?.id) {
        nextSnapshots[workout.id] = workout
      }
    })
    snapshots.value = nextSnapshots

    const nextIds = workouts.map((workout) => workout.id)
    if (!sameIds(selectedWorkoutIds.value, nextIds)) {
      selectedWorkoutIds.value = nextIds
    }
  }

  function clear() {
    selectedWorkoutIds.value = []
  }

  function clearAll() {
    selectedWorkoutIds.value = []
    snapshots.value = {}
  }

  function setWorkoutIds(workoutIds: string[]) {
    const uniqueIds = Array.from(new Set(workoutIds.filter(Boolean)))
    const nextIds = uniqueIds.slice(0, MAX_COMPARED_WORKOUTS)
    if (import.meta.client && nextIds.length < uniqueIds.length) warnAboutLimit()
    if (!sameIds(selectedWorkoutIds.value, nextIds)) {
      selectedWorkoutIds.value = nextIds
    }
  }

  return {
    selectedWorkoutIds,
    selectedWorkouts,
    count,
    isSelected,
    addWorkout,
    removeWorkout,
    toggleWorkout,
    replaceWorkouts,
    clear,
    clearAll,
    setWorkoutIds
  }
})
