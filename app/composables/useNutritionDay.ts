import { useTranslate } from '@tolgee/vue'
import { getCalendarActivities, getCalendarActivityDateKey } from '~/utils/calendar'
import {
  getPlannedWorkoutsWithMissingStartTime,
  isSkippedWorkout,
  mapNutritionToTimeline
} from '~/utils/nutrition-timeline'

/** One day of nutrition: the record with its plan, the day's workouts and the merged timeline. */
export const useNutritionDay = (
  id: () => string,
  options?: { fetchCalendar?: (date: string) => Promise<any> }
) => {
  const { t } = useTranslate('nutrition')
  const { timezone } = useFormat()
  const userStore = useUserStore()

  const fetchPage = usePageFetch()
  const nutrition = usePageState<any>('nutrition-day', () => null)
  const workouts = usePageState<any[]>('nutrition-day:workouts', () => [])
  const settings = usePageState<any>('nutrition-day:settings', () => null)
  /** The day that all of the above is of. */
  const loadedDay = usePageState<string | null>('nutrition-day:id', () => null)
  if (loadedDay.value !== id()) {
    nutrition.value = null
    loadedDay.value = null
  }
  const loading = ref(loadedDay.value === null)
  const error = ref<string | null>(null)
  const isPartial = ref(false)

  // Only the latest request may update the page, so a slow response cannot show another day
  let latestId = 0

  async function load() {
    const requestId = ++latestId
    const isStale = () => requestId !== latestId

    // The same day again is loaded behind what is shown
    loading.value = loadedDay.value !== id()
    error.value = null

    const dayId = id()
    const isDateKey = /^\d{4}-\d{2}-\d{2}$/.test(dayId)
    const fetchCalendar =
      options?.fetchCalendar ||
      ((date: string) => fetchPage('/api/calendar', { query: { startDate: date, endDate: date } }))

    const profilePromise = fetchPage('/api/profile/nutrition')
    const eagerCalendarPromise = isDateKey ? fetchCalendar(dayId) : null
    // Handled below, unless the day itself fails first
    profilePromise.catch(() => {})
    eagerCalendarPromise?.catch(() => {})

    try {
      const day = await fetchPage(`/api/nutrition/${dayId}`, {
        query: { currentTime: new Date().toISOString() }
      })
      if (isStale()) return
      nutrition.value = day
    } catch (fetchError) {
      if (isStale()) return
      if (import.meta.server) throw fetchError
      console.error('Failed to load the nutrition day:', fetchError)
      error.value = t.value('detail_load_error')
      loading.value = false
      return
    }

    const date = nutrition.value.date
    const dayKey = new Date(date).toISOString().slice(0, 10)
    const [calendar, profile] = await Promise.allSettled([
      eagerCalendarPromise ?? fetchCalendar(date),
      profilePromise
    ])
    if (isStale()) return

    workouts.value =
      calendar.status === 'fulfilled'
        ? getCalendarActivities(calendar.value).filter(
            (activity: any) =>
              (activity.source === 'completed' ||
                (activity.source === 'planned' && !activity.isDoneElsewhere)) &&
              activity.type !== 'Rest' &&
              activity.type !== 'Note' &&
              !isSkippedWorkout(activity) &&
              // The calendar answers with a day of margin, for athletes far from UTC.
              getCalendarActivityDateKey(activity, timezone.value) === dayKey
          )
        : []
    settings.value = profile.status === 'fulfilled' ? profile.value.settings : null
    isPartial.value = calendar.status === 'rejected' || profile.status === 'rejected'
    if (import.meta.server && isPartial.value) throw new Error('The nutrition day is incomplete')
    loadedDay.value = dayId
    loading.value = false
  }

  watch(id, () => {
    nutrition.value = null
    load()
  })

  const timeline = computed(() => {
    if (!nutrition.value || !settings.value) return []

    try {
      return mapNutritionToTimeline(nutrition.value, workouts.value, {
        preWorkoutWindow: settings.value.preWorkoutWindow || 90,
        postWorkoutWindow: settings.value.postWorkoutWindow || 60,
        baseProteinPerKg: settings.value.baseProteinPerKg || 1.6,
        baseFatPerKg: settings.value.baseFatPerKg || 1.0,
        weight: userStore.currentWeightKg || 75,
        mealPattern: settings.value.mealPattern,
        timezone: timezone.value,
        mergeWindows:
          userStore.user?.dashboardSettings?.nutritionCharts?.timeline?.mergeWindows ?? true
      })
    } catch (mapError) {
      console.error('Failed to build the fueling timeline:', mapError)
      return []
    }
  })

  const fuelState = computed(() => {
    const plan = nutrition.value?.fuelingPlan
    if (!plan) return 1

    // The plan reports the day's fuel state directly; older plans only name it in a description.
    const fromPlan = Number(plan.dailyTotals?.fuelState)
    if (Number.isFinite(fromPlan) && fromPlan >= 1) return fromPlan

    const intra = plan.windows?.find((window: any) => window.type === 'INTRA_WORKOUT')
    return Number(intra?.description?.match(/State ([23])/)?.[1] ?? 1)
  })

  const workoutsWithoutStart = computed(() =>
    getPlannedWorkoutsWithMissingStartTime(workouts.value)
  )

  return {
    nutrition,
    workouts,
    settings,
    loading,
    error,
    isPartial,
    timeline,
    fuelState,
    workoutsWithoutStart,
    load
  }
}
