import { defineStore } from 'pinia'
import { showDashboardProgressToast } from '~/utils/dashboard-progress-toast'

export const useRecommendationStore = defineStore('recommendation', () => {
  const todayRecommendation = ref<any>(null)
  const todayWorkouts = ref<any[]>([])
  const loading = ref(false)
  const loadingWorkout = ref(false)
  const workoutsLoaded = ref(false)
  const workoutsFailed = ref(false)
  const generating = ref(false)
  const generatingAdHoc = ref(false)
  const currentRecommendationId = ref<string | null>(null)
  const toast = useToast()
  const { t } = useAppTranslate('dashboard')
  const { serverError } = useAppServerMessage()
  const { refresh: refreshRuns } = useUserRuns()
  const { onTaskCompleted, onTaskFailed } = useUserRunsState()

  async function fetchTodayWorkout() {
    loadingWorkout.value = true
    try {
      const data = (await ($fetch as any)('/api/workouts/planned/today')) as any[]
      todayWorkouts.value = (data || []).sort((a: any, b: any) => {
        const getTime = (workout: any) => {
          if (workout.startTime) return workout.startTime
          // For completed workouts, extract time from date
          const date = new Date(workout.date)
          const h = date.getUTCHours().toString().padStart(2, '0')
          const m = date.getUTCMinutes().toString().padStart(2, '0')
          return `${h}:${m}`
        }
        return getTime(a).localeCompare(getTime(b))
      })
      workoutsFailed.value = false
    } catch (error) {
      // What was loaded before stays; a failure must not read as "nothing planned"
      console.error('Failed to fetch today workouts:', error)
      workoutsFailed.value = true
    } finally {
      loadingWorkout.value = false
      workoutsLoaded.value = true
    }
  }

  async function fetchTodayRecommendation() {
    loading.value = true
    try {
      const data = await ($fetch as any)('/api/recommendations/today')
      todayRecommendation.value = data ?? null
    } catch (error: any) {
      if (error?.statusCode === 404) {
        todayRecommendation.value = null
      } else {
        console.error('Error fetching recommendation:', error)
      }
    } finally {
      loading.value = false
    }
  }

  async function generateTodayRecommendation(userFeedback?: string) {
    if (generating.value) return

    generating.value = true
    try {
      await ($fetch as any)('/api/recommendations/today', {
        method: 'POST',
        body: { userFeedback }
      })
      refreshRuns()

      showDashboardProgressToast(
        toast,
        {
          title: userFeedback ? t('store_rec_regenerating') : t('wellness_modal_analysis_started'),
          description: userFeedback
            ? t('store_rec_regenerating_desc')
            : t('store_rec_started_desc'),
          color: 'success',
          icon: 'i-ph-arrows-clockwise-bold'
        },
        userFeedback ? 'recommendation.regenerate.start' : 'recommendation.analysis.start'
      )
    } catch (error: any) {
      generating.value = false

      if (error.statusCode === 429 || error.status === 429) {
        const { showQuotaPaywall } = useQuotaPaywall()
        await showQuotaPaywall({
          operation: 'activity_recommendation',
          reason: 'quota_exceeded'
        })
        return
      }

      toast.add({
        title: t('daily_checkin_generation_failed'),
        description: serverError(error) || t('store_rec_failed_desc'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    }
  }

  async function generateAdHocWorkout(params: any) {
    generatingAdHoc.value = true
    try {
      const { success } = await ($fetch as any)('/api/workouts/generate', {
        method: 'POST',
        body: params
      })

      if (success) {
        refreshRuns()
        toast.add({
          title: t('store_workout_started'),
          description: t('store_workout_started_desc'),
          color: 'success'
        })
      } else {
        generatingAdHoc.value = false
        toast.add({
          title: t('daily_checkin_generation_failed'),
          description: t('store_workout_start_failed_desc'),
          color: 'error'
        })
      }
    } catch (error: any) {
      generatingAdHoc.value = false

      if (error.statusCode === 429 || error.status === 429) {
        const { showQuotaPaywall } = useQuotaPaywall()
        await showQuotaPaywall({
          operation: 'generate_structured_workout',
          reason: 'quota_exceeded'
        })
        return
      }

      toast.add({ title: t('daily_checkin_generation_failed'), color: 'error' })
    }
  }

  // Listeners
  onTaskCompleted('recommend-today-activity', async (run) => {
    // Assuming the task output contains the recommendation or we fetch it
    await fetchTodayRecommendation()
    generating.value = false
    currentRecommendationId.value = null
    showDashboardProgressToast(
      toast,
      {
        title: t('wellness_modal_analysis_complete'),
        description: t('store_rec_ready_desc'),
        color: 'success',
        icon: 'i-ph-check-circle-bold',
        duration: 2500
      },
      'recommendation.analysis.complete'
    )
  })

  // A run that is cancelled or times out leaves no result either
  const ENDED_WITHOUT_RESULT = ['FAILED', 'TIMED_OUT', 'CANCELED', 'CRASHED', 'SYSTEM_FAILURE']

  onTaskFailed(
    'recommend-today-activity',
    async () => {
      generating.value = false
      currentRecommendationId.value = null
      await fetchTodayRecommendation()
      toast.add({
        title: t('daily_checkin_generation_failed'),
        description: t('store_rec_failed_desc'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    },
    { statuses: ENDED_WITHOUT_RESULT }
  )

  onTaskCompleted('generate-ad-hoc-workout', async (run) => {
    await fetchTodayWorkout()
    generatingAdHoc.value = false
    toast.add({ title: t('store_workout_ready'), color: 'success' })
    // Auto-generate recommendation for the new workout
    await generateTodayRecommendation()
  })

  onTaskFailed(
    'generate-ad-hoc-workout',
    async (run) => {
      generatingAdHoc.value = false
      toast.add({
        title: t('store_workout_failed'),
        description: run.error?.message || t('store_workout_failed_desc'),
        color: 'error'
      })
    },
    { statuses: ENDED_WITHOUT_RESULT }
  )

  async function acceptRecommendation(id: string) {
    if (!id) return

    try {
      const result = await ($fetch as any)(`/api/recommendations/${id}/accept`, {
        method: 'POST'
      })
      const stepsFailed = result?.structureGeneration === 'failed'

      toast.add({
        title: t('store_plan_updated'),
        description: t(
          stepsFailed ? 'store_plan_updated_no_steps_desc' : 'store_plan_updated_desc'
        ),
        color: stepsFailed ? 'warning' : 'success',
        icon: stepsFailed ? 'i-ph-warning-circle-bold' : 'i-ph-check-circle-bold'
      })

      // Refresh both recommendation and workout
      await Promise.all([fetchTodayRecommendation(), fetchTodayWorkout()])

      return true
    } catch (error: any) {
      toast.add({
        title: t('store_update_failed'),
        description: serverError(error) || t('store_accept_failed_desc'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
      return false
    }
  }

  return {
    todayRecommendation,
    todayWorkouts,
    loading,
    loadingWorkout,
    workoutsLoaded,
    workoutsFailed,
    generating,
    generatingAdHoc,
    fetchTodayRecommendation,
    fetchTodayWorkout,
    generateTodayRecommendation,
    generateAdHocWorkout,
    acceptRecommendation
  }
})
