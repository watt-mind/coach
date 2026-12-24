import { defineStore } from 'pinia'
import { showDashboardProgressToast } from '~/utils/dashboard-progress-toast'

export const useRecommendationStore = defineStore('recommendation', () => {
  const todayRecommendation = ref<any>(null)
  const todayWorkouts = ref<any[]>([])
  const loading = ref(false)
  const loadingWorkout = ref(false)
  const generating = ref(false)
  const generatingAdHoc = ref(false)
  const currentRecommendationId = ref<string | null>(null)
  const toast = useToast()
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
    } catch (error) {
      console.error('Failed to fetch today workouts:', error)
      todayWorkouts.value = []
    } finally {
      loadingWorkout.value = false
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
          title: userFeedback ? 'Regenerating Recommendation' : 'Analysis Started',
          description: userFeedback
            ? 'Updating plan based on your feedback...'
            : 'Analyzing your recovery and planned workout...',
          color: 'success',
          icon: 'i-heroicons-arrow-path'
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
        title: 'Generation Failed',
        description: error.data?.message || 'Failed to generate recommendation',
        color: 'error',
        icon: 'i-heroicons-exclamation-circle'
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
          title: 'Generating Workout',
          description: 'AI is designing your workout...',
          color: 'success'
        })
      } else {
        generatingAdHoc.value = false
        toast.add({
          title: 'Generation Failed',
          description: 'Workout generation could not be started.',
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

      toast.add({ title: 'Generation Failed', color: 'error' })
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
        title: 'Analysis Complete',
        description: 'Your training recommendation is ready!',
        color: 'success',
        icon: 'i-heroicons-check-circle',
        duration: 2500
      },
      'recommendation.analysis.complete'
    )
  })

  onTaskCompleted('generate-ad-hoc-workout', async (run) => {
    await fetchTodayWorkout()
    generatingAdHoc.value = false
    toast.add({ title: 'Workout Ready', color: 'success' })
    // Auto-generate recommendation for the new workout
    await generateTodayRecommendation()
  })

  onTaskFailed('generate-ad-hoc-workout', async (run) => {
    generatingAdHoc.value = false
    toast.add({
      title: 'Workout generation failed',
      description: run.error?.message || 'Failed to generate workout',
      color: 'error'
    })
  })

  async function acceptRecommendation(id: string) {
    if (!id) return

    try {
      await ($fetch as any)(`/api/recommendations/${id}/accept`, { method: 'POST' })

      toast.add({
        title: 'Plan Updated',
        description: 'The workout has been modified based on the recommendation.',
        color: 'success',
        icon: 'i-heroicons-check-circle'
      })

      // Refresh both recommendation and workout
      await Promise.all([fetchTodayRecommendation(), fetchTodayWorkout()])

      return true
    } catch (error: any) {
      toast.add({
        title: 'Update Failed',
        description: error.data?.message || 'Failed to accept recommendation',
        color: 'error',
        icon: 'i-heroicons-exclamation-circle'
      })
      return false
    }
  }

  return {
    todayRecommendation,
    todayWorkouts,
    loading,
    loadingWorkout,
    generating,
    generatingAdHoc,
    fetchTodayRecommendation,
    fetchTodayWorkout,
    generateTodayRecommendation,
    generateAdHocWorkout,
    acceptRecommendation
  }
})
