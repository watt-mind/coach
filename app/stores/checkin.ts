import { defineStore } from 'pinia'

export const useCheckinStore = defineStore('checkin', () => {
  const currentCheckin = ref<any>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)

  const isCompleted = computed(() => {
    if (!currentCheckin.value?.questions) return false
    const questions = currentCheckin.value.questions as any[]
    if (questions.length === 0) return false
    // Consider completed if at least one question is answered?
    // Or all? User said "When for that day the questions has been answered/saved"
    // Let's say if there are questions and they all have answers.
    return questions.every((q) => q.answer !== undefined && q.answer !== null)
  })

  /** Saved, but not every question has an answer yet. */
  const isPartlyAnswered = computed(
    () =>
      !isCompleted.value &&
      Boolean(
        currentCheckin.value?.userNotes ||
        (currentCheckin.value?.questions as any[] | undefined)?.some((q) => q.answer)
      )
  )

  let todayRequest = 0
  async function fetchToday() {
    const request = ++todayRequest
    error.value = null
    try {
      loading.value = true
      const data = await usePageFetch()('/api/checkin/today')
      if (request === todayRequest) currentCheckin.value = data
    } catch (e: any) {
      if (import.meta.server) throw e
      if (request === todayRequest) error.value = e.message
    } finally {
      if (request === todayRequest) loading.value = false
    }
  }

  return {
    currentCheckin,
    loading,
    error,
    isCompleted,
    isPartlyAnswered,
    fetchToday
  }
})
