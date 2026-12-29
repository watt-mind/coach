import { generationOutcome, GENERATION_FAILURE_STATUSES } from '~/utils/generation-outcome'
import { defineStore } from 'pinia'
import { showDashboardProgressToast } from '~/utils/dashboard-progress-toast'
import { createRepeatable } from '~/utils/repeatable-create'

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

  function setTodayWorkouts(data: any[]) {
    todayWorkouts.value = data.slice().sort((a: any, b: any) => {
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
    workoutsLoaded.value = true
  }

  const todayDay = ref<string | null>(null)
  const todayAthlete = ref<string | null>(null)

  function startDay(day: string, athleteId?: string | null) {
    const isNewDay =
      todayDay.value !== null &&
      (todayDay.value !== day || (todayAthlete.value !== null && todayAthlete.value !== athleteId))
    todayAthlete.value = athleteId ?? null
    todayDay.value = day
    if (!isNewDay) return false
    workoutRequest++
    recommendationRequest++
    loadingWorkout.value = false
    loading.value = false
    todayWorkouts.value = []
    todayRecommendation.value = null
    workoutsLoaded.value = false
    workoutsFailed.value = false
    return true
  }

  let workoutRequest = 0
  async function fetchTodayWorkout() {
    const request = ++workoutRequest
    loadingWorkout.value = true
    try {
      const data = (await ($fetch as any)('/api/workouts/planned/today')) as any[]
      if (request === workoutRequest) setTodayWorkouts(data || [])
    } catch (error) {
      if (request !== workoutRequest) return
      // What was loaded before stays; a failure must not read as "nothing planned"
      console.error('Failed to fetch today workouts:', error)
      workoutsFailed.value = true
    } finally {
      if (request === workoutRequest) {
        loadingWorkout.value = false
        workoutsLoaded.value = true
      }
    }
  }

  let recommendationRequest = 0
  async function fetchTodayRecommendation({ background = false } = {}) {
    const request = ++recommendationRequest
    loading.value = !background
    try {
      const data = await ($fetch as any)('/api/recommendations/today')
      if (request === recommendationRequest) todayRecommendation.value = data ?? null
    } catch (error: any) {
      if (request !== recommendationRequest) return
      if (error?.statusCode === 404) {
        todayRecommendation.value = null
      } else {
        console.error('Error fetching recommendation:', error)
      }
    } finally {
      if (request === recommendationRequest) loading.value = false
    }
  }

  /**
   * Resolves to whether the server took the request. `followUpOf` is the run that led to this
   * request; the server takes one request per run. `recommendationId` is the advice that the
   * feedback is about.
   */
  async function generateTodayRecommendation(
    userFeedback?: string,
    followUpOf?: string,
    recommendationId?: string
  ) {
    if (generating.value) return false

    generating.value = true
    try {
      const response = await ($fetch as any)('/api/recommendations/today', {
        method: 'POST',
        body: { userFeedback, followUpOf, recommendationId }
      })
      refreshRuns()
      if (response?.duplicate) {
        // Another tab asked first; its run reports here as well.
        generating.value = false
        await fetchTodayRecommendation({ background: true })
        return true
      }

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
      return true
    } catch (error: any) {
      generating.value = false

      if (error.statusCode === 429 || error.status === 429) {
        const { showQuotaPaywall } = useQuotaPaywall()
        await showQuotaPaywall({
          operation: 'activity_recommendation',
          reason: 'quota_exceeded'
        })
        return false
      }

      // The feedback was about advice that is no longer the latest.
      if ((error.statusCode ?? error.status) === 409)
        await fetchTodayRecommendation({ background: true })
      toast.add({
        title: t('daily_checkin_generation_failed'),
        description: serverError(error) || t('store_rec_failed_desc'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
      return false
    }
  }

  let sendAdHocRequest = createRepeatable()
  async function generateAdHocWorkout(params: any) {
    generatingAdHoc.value = true
    try {
      const { success } = await sendAdHocRequest<any>(JSON.stringify(params), (requestId) =>
        ($fetch as any)('/api/workouts/generate', {
          method: 'POST',
          body: { ...params, requestId }
        })
      )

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
  async function finishRecommendation(outcome: ReturnType<typeof generationOutcome>) {
    generating.value = false
    currentRecommendationId.value = null
    await fetchTodayRecommendation()
    if (outcome === 'skipped') return
    if (outcome === 'failed') {
      toast.add({
        title: t('daily_checkin_generation_failed'),
        description: t('store_rec_failed_desc'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
      return
    }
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
  }

  async function finishWorkout(outcome: ReturnType<typeof generationOutcome>, runId?: string) {
    generatingAdHoc.value = false
    // The athlete has seen how it ended, so asking again means another workout
    sendAdHocRequest = createRepeatable()
    if (outcome === 'skipped') return
    if (outcome === 'failed') {
      toast.add({
        title: t('store_workout_failed'),
        description: t('store_workout_failed_desc'),
        color: 'error'
      })
      return
    }
    await fetchTodayWorkout()
    if (!runId) return
    toast.add({ title: t('store_workout_ready'), color: 'success' })
    await generateTodayRecommendation(undefined, runId)
  }
  onTaskCompleted('recommend-today-activity', (run) =>
    finishRecommendation(run.resultUnknown ? 'skipped' : generationOutcome(run.output))
  )
  onTaskFailed('recommend-today-activity', () => finishRecommendation('failed'), {
    statuses: GENERATION_FAILURE_STATUSES
  })
  onTaskCompleted('generate-ad-hoc-workout', (run) =>
    // Without a stored result it ended long ago, and advice must not be asked for again.
    finishWorkout(generationOutcome(run.output), run.output === null ? undefined : run.id)
  )
  onTaskFailed('generate-ad-hoc-workout', () => finishWorkout('failed'), {
    statuses: GENERATION_FAILURE_STATUSES
  })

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
      if ((error.statusCode ?? error.status) === 409)
        await Promise.all([fetchTodayRecommendation(), fetchTodayWorkout()])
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
    todayDay,
    todayAthlete,
    startDay,
    loading,
    loadingWorkout,
    workoutsLoaded,
    workoutsFailed,
    generating,
    generatingAdHoc,
    fetchTodayRecommendation,
    setTodayWorkouts,
    fetchTodayWorkout,
    generateTodayRecommendation,
    generateAdHocWorkout,
    acceptRecommendation
  }
})
