import { useTranslate } from '@tolgee/vue'

export const useDataStatus = () => {
  const { getUserLocalDate } = useFormat()
  const { t } = useTranslate('dashboard')

  const getDaysAgo = (dateStr: string | null | undefined): number | null => {
    if (!dateStr) return null

    const targetDate = new Date(dateStr)
    const today = getUserLocalDate() // User's local "today" at midnight

    // Normalize both to UTC midnight timestamps for accurate day diff
    const utcToday = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
    const utcTarget = Date.UTC(
      targetDate.getFullYear(),
      targetDate.getMonth(),
      targetDate.getDate()
    )

    const diffTime = utcToday - utcTarget
    return Math.floor(diffTime / (1000 * 60 * 60 * 24))
  }

  const checkWellnessStale = (latestWellnessDate: string | null | undefined) => {
    if (!latestWellnessDate) return { isStale: true, label: t.value('data_status_none') }

    const wellnessDateObj = new Date(latestWellnessDate)
    const todayObj = getUserLocalDate()

    // Compare dates only (ignoring time)
    const wellnessDateStr = wellnessDateObj.toISOString().split('T')[0]
    const todayStr = todayObj.toISOString().split('T')[0]

    if (wellnessDateStr === todayStr)
      return { isStale: false, label: t.value('data_status_current') }

    const daysAgo = getDaysAgo(latestWellnessDate)
    if (daysAgo !== null && daysAgo < 0) {
      return { isStale: true, label: t.value('data_status_future') }
    }
    if (daysAgo === 1) return { isStale: true, label: t.value('data_status_yesterday') }

    return { isStale: true, label: t.value('data_status_days_old', { count: daysAgo ?? 0 }) }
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
    const daysAgo = getDaysAgo(profileLastUpdated)
    if (daysAgo !== null && daysAgo > 7) {
      return { isStale: true, label: t.value('profile_status_days_old', { count: daysAgo }) }
    }

    return { isStale: false, label: t.value('profile_status_current') }
  }

  return {
    checkWellnessStale,
    checkProfileStale
  }
}
