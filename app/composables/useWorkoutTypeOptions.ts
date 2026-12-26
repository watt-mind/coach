import { useTranslate } from '@tolgee/vue'
import { useEnumLabel } from '~/composables/useEnumLabel'

/** The sport of the latest of these workouts, for a form that has to start with one. */
export function latestWorkoutType(
  workouts: { type?: string | null; date: string | Date }[]
): string | null {
  const time = (workout: { date: string | Date }) => new Date(workout.date).getTime()
  const typed = workouts.filter((workout) => workout.type)
  return typed.length ? typed.reduce((a, b) => (time(b) > time(a) ? b : a)).type! : null
}

/** The sports that an athlete can choose for a completed workout. */
export function useWorkoutTypeOptions() {
  const { t } = useTranslate('workout')
  const { activityTypeLabel } = useEnumLabel()
  const named = (value: string) => ({ label: activityTypeLabel(value), value })
  return computed(() => [
    { label: t.value('editor_type_ride'), value: 'Ride' },
    { label: t.value('editor_type_virtual_ride'), value: 'VirtualRide' },
    { label: t.value('editor_type_mtb'), value: 'MountainBikeRide' },
    { label: t.value('editor_type_gravel'), value: 'GravelRide' },
    { label: t.value('editor_type_ebike'), value: 'EBikeRide' },
    named('Handcycle'),
    { label: t.value('editor_type_run'), value: 'Run' },
    { label: t.value('editor_type_virtual_run'), value: 'VirtualRun' },
    { label: t.value('editor_type_trail_run'), value: 'TrailRun' },
    { label: t.value('editor_type_walk'), value: 'Walk' },
    { label: t.value('editor_type_hike'), value: 'Hike' },
    named('Wheelchair'),
    { label: t.value('editor_type_swim'), value: 'Swim' },
    { label: t.value('editor_type_nordic_ski'), value: 'NordicSki' },
    { label: t.value('editor_type_alpine_ski'), value: 'AlpineSki' },
    { label: t.value('editor_type_backcountry_ski'), value: 'BackcountrySki' },
    { label: t.value('editor_type_roller_ski'), value: 'RollerSki' },
    { label: t.value('editor_type_virtual_ski'), value: 'VirtualSki' },
    { label: t.value('editor_type_snowboard'), value: 'Snowboard' },
    { label: t.value('editor_type_hyrox'), value: 'Hyrox' },
    { label: t.value('editor_type_strength'), value: 'WeightTraining' },
    { label: t.value('editor_type_yoga'), value: 'Yoga' },
    { label: t.value('editor_type_pilates'), value: 'Pilates' },
    { label: t.value('editor_type_rowing'), value: 'Rowing' },
    { label: t.value('editor_type_stair'), value: 'StairStepper' },
    { label: t.value('editor_type_elliptical'), value: 'Elliptical' },
    ...[
      'Tennis',
      'Soccer',
      'Football',
      'Basketball',
      'Golf',
      'RockClimbing',
      'Kayaking',
      'StandUpPaddling',
      'Surfing',
      'Kitesurf',
      'IceSkate',
      'InlineSkate'
    ].map(named),
    { label: t.value('editor_type_generic'), value: 'Workout' },
    { label: t.value('editor_type_other'), value: 'Other' }
  ])
}
