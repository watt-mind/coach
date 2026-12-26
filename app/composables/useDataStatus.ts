import { useTranslate } from '@tolgee/vue'

export const useDataStatus = () => {
  const { localDay, timezone } = useAthleteDay()
  const { t } = useTranslate('dashboard')

  const getDaysAgo = (day: string) => (localDay.value.getTime() - Date.parse(day)) / 86_400_000

  const checkWellnessStale = (latestWellnessDate: string | null | undefined) => {
    if (!latestWellnessDate) return { isStale: true, label: t.value('data_status_none') }

    const daysAgo = getDaysAgo(latestWellnessDate.slice(0, 10))
    if (daysAgo === 0) return { isStale: false, label: t.value('data_status_current') }
    if (daysAgo < 0) return { isStale: true, label: t.value('data_status_future') }
    if (daysAgo === 1) return { isStale: true, label: t.value('data_status_yesterday') }

    return { isStale: true, label: t.value('data_status_days_old', { count: daysAgo }) }
  }

  const checkProfileStale = (
    profileLastUpdated: string | null | undefined,
    latestWorkoutDate?: string | null
  ) => {
    if (!profileLastUpdated) return { isStale: true, label: t.value('profile_status_none') }

    // Check if there are newer workouts since the last profile generation
    if (latestWorkoutDate) {
      const profileDate = new Date(profileLastUpdated).getTime()
      const workoutDate = new Date(latestWorkoutDate).getTime()
      if (workoutDate > profileDate) {
        return { isStale: true, label: t.value('profile_status_new_workouts') }
      }
    }

    // Fallback to time-based staleness (7 days)
    const daysAgo = getDaysAgo(formatUserDate(profileLastUpdated, timezone.value))
    if (daysAgo > 7) {
      return { isStale: true, label: t.value('profile_status_days_old', { count: daysAgo }) }
    }

    return { isStale: false, label: t.value('profile_status_current') }
  }

  return {
    checkWellnessStale,
    checkProfileStale
  }
}
