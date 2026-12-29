<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { getWeeklyMetric } from '#shared/goal-current-value'
  import { isSameCalendarWeek } from '~/utils/calendar'
  import EventGoalWizard from '~/components/goals/EventGoalWizard.vue'
  import GoalCard from '~/components/goals/GoalCard.vue'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'

  const { serverError } = useServerMessage()

  definePageMeta({
    middleware: 'auth'
  })

  const { t } = useTranslate('goals')
  const route = useRoute()
  const router = useRouter()
  const toast = useToast()

  const editingGoalId = computed(() => route.query.edit as string)

  const { data, pending: loading, error: goalsError, refresh } = await useFetch('/api/goals')

  const PRIORITY_RANK: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 }
  const goalDay = (goal: any) => goal.eventDate || goal.targetDate || '9999'

  // Highest priority first, then the nearest date.
  const goals = computed(() =>
    [...(data.value?.goals || [])].sort(
      (a: any, b: any) =>
        (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1) ||
        String(goalDay(a)).localeCompare(String(goalDay(b)))
    )
  )
  const activeGoals = computed(() => goals.value.filter((g: any) => g.status === 'ACTIVE'))
  const { timezone } = useFormat()
  const today = useZonedDay(timezone)
  watch(today, (day, previous) => {
    if (!isSameCalendarWeek(day, previous) && activeGoals.value.some(getWeeklyMetric)) {
      void refresh()
    }
  })
  const editingGoal = computed(() => goals.value.find((g: any) => g.id === editingGoalId.value))
  // Without the goal to edit, the wizard would create a new one.
  const showWizard = computed(() => (editingGoalId.value ? !!editingGoal.value : !!route.query.new))

  const showDeleteModal = ref(false)
  const deleting = ref(false)
  const goalToDelete = ref<string | null>(null)

  // AI Features
  const suggestionsLoading = ref(false)
  const reviewLoading = ref(false)
  const suggestions = ref<any>(null)
  const review = ref<any>(null)
  const showSuggestions = ref(false)
  watch(suggestionsLoading, (busy) => {
    if (!busy && !suggestions.value) showSuggestions.value = false
  })
  const showReview = ref(false)
  watch(reviewLoading, (busy) => {
    if (!busy && !review.value) showReview.value = false
  })
  const acceptingSuggestionKeys = ref<string[]>([])
  const acceptedSuggestionKeys = ref<string[]>([])

  // Background Task Monitoring
  const { refresh: refreshRuns } = useUserRuns()
  const { onTaskCompleted, onTaskFailed } = useUserRunsState()

  // The place in the whole list goes along, because two suggestions can have the same title.
  const visibleSuggestions = computed(() =>
    ((suggestions.value?.suggested_goals || []) as any[])
      .map((suggestion, index) => ({ suggestion, index }))
      .filter(({ index }) => !acceptedSuggestionKeys.value.includes(getSuggestionKey(index)))
  )

  const suggestionsRunId = ref('')
  function getSuggestionKey(index: number) {
    return `${suggestionsRunId.value}:${index}`
  }

  function isAcceptingSuggestion(index: number) {
    return acceptingSuggestionKeys.value.includes(getSuggestionKey(index))
  }

  function getPriorityColor(priority?: string) {
    if (priority === 'HIGH') return 'error'
    if (priority === 'MEDIUM') return 'warning'
    return 'primary'
  }

  function getDifficultyColor(difficulty?: string) {
    if (difficulty === 'easy') return 'success'
    if (difficulty === 'moderate') return 'primary'
    if (difficulty === 'challenging') return 'warning'
    return 'error'
  }

  // AI output with a fixed set of values; unknown values show as received.
  const ENUM_VALUES: Record<string, string[]> = {
    priority: ['HIGH', 'MEDIUM', 'LOW'],
    difficulty: ['easy', 'moderate', 'challenging', 'very_challenging'],
    type: ['BODY_COMPOSITION', 'EVENT', 'PERFORMANCE', 'CONSISTENCY'],
    balance: ['well_balanced', 'needs_rebalancing', 'too_ambitious', 'too_conservative'],
    alignment: ['excellent', 'good', 'fair', 'poor'],
    assessment: [
      'realistic',
      'slightly_ambitious',
      'too_ambitious',
      'too_conservative',
      'needs_adjustment'
    ]
  }

  function enumLabel(group: string, value?: string) {
    if (!value) return value
    return ENUM_VALUES[group]?.includes(value)
      ? t.value(`enum_${group}_${value.toLowerCase()}`)
      : value.replaceAll('_', ' ')
  }

  function formatGoalType(type?: string) {
    return enumLabel('type', type) || t.value('enum_type_goal')
  }

  function adjustmentReason(adjustments?: { reasoningText?: string; reasoning?: string }) {
    return adjustments?.reasoningText || adjustments?.reasoning
  }

  function getGoalBalanceColor(balance?: string) {
    if (balance === 'well_balanced') return 'success'
    if (balance === 'needs_rebalancing') return 'warning'
    return 'error'
  }

  function getAlignmentColor(alignment?: string) {
    if (alignment === 'excellent') return 'success'
    if (alignment === 'good') return 'primary'
    return 'warning'
  }

  function getAssessmentColor(assessment?: string) {
    if (assessment === 'realistic') return 'success'
    if (assessment === 'slightly_ambitious') return 'primary'
    if (assessment === 'too_ambitious') return 'error'
    if (assessment === 'too_conservative') return 'warning'
    return 'neutral'
  }

  function formatSuggestionTarget(suggestion: any) {
    if (
      suggestion?.currentValue == null ||
      suggestion?.targetValue == null ||
      !suggestion?.metric
    ) {
      return null
    }

    return `${suggestion.currentValue} -> ${suggestion.targetValue} ${suggestion.metric}`
  }

  async function fetchRunOutput(runId: string) {
    try {
      const run = await ($fetch as any)(`/api/runs/${runId}`)
      return run?.output ?? null
    } catch {
      return null
    }
  }

  // Listeners
  onTaskCompleted('suggest-goals', async (run) => {
    const output = run.output ?? (await fetchRunOutput(run.id))

    if (output?.suggestions) {
      suggestionsRunId.value = run.id
      suggestions.value = output.suggestions
      suggestionsLoading.value = false
      toast.add({
        title: t.value('page_toast_suggestions_ready'),
        description: t.value('page_toast_suggestions_ready_desc'),
        color: 'success'
      })
      return
    }

    if (output?.reason === 'QUOTA_EXCEEDED') {
      suggestionsLoading.value = false
      toast.add({
        title: t.value('page_toast_suggestion_limit'),
        description: t.value('page_toast_suggestion_limit_desc'),
        color: 'warning'
      })
      return
    }

    suggestionsLoading.value = false
  })

  onTaskCompleted('review-goals', async (run) => {
    const output = run.output ?? (await fetchRunOutput(run.id))

    if (output?.review) {
      review.value = output.review
      reviewLoading.value = false
      toast.add({
        title: t.value('page_toast_review_complete'),
        description: t.value('page_toast_review_complete_desc'),
        color: 'success'
      })
      return
    }

    if (output?.reason === 'QUOTA_EXCEEDED') {
      reviewLoading.value = false
      toast.add({
        title: t.value('page_toast_review_limit'),
        description: t.value('page_toast_review_limit_desc'),
        color: 'warning'
      })
      return
    }

    if (output?.reason === 'NO_ACTIVE_GOALS') {
      reviewLoading.value = false
      showReview.value = false
      toast.add({
        title: t.value('page_toast_no_current_goals'),
        description: t.value('page_toast_no_current_goals_desc'),
        color: 'warning'
      })
      return
    }

    reviewLoading.value = false
  })

  const failureOptions = { statuses: ['FAILED', 'TIMED_OUT', 'CANCELED'] }
  onTaskFailed(
    'suggest-goals',
    async (run) => {
      suggestionsLoading.value = false
      toast.add({
        title: t.value('page_toast_suggestion_failed'),
        description: run.error?.message || t.value('page_toast_suggestion_failed_desc'),
        color: 'error'
      })
    },
    failureOptions
  )

  onTaskFailed(
    'review-goals',
    async (run) => {
      reviewLoading.value = false
      toast.add({
        title: t.value('page_toast_review_failed'),
        description: run.error?.message || t.value('page_toast_review_failed_desc'),
        color: 'error'
      })
    },
    failureOptions
  )

  function handleEdit(goal: any) {
    router.push({ query: { edit: goal.id } })
  }

  // An accepted event suggestion that waits in the wizard for its event
  const suggestedEventGoal = ref<any>(null)
  watch(showWizard, (open) => {
    if (!open) suggestedEventGoal.value = null
  })

  function openNewGoal() {
    router.push({ query: { new: 'true' } })
  }

  function closeWizard() {
    router.push({ query: {} })
  }

  async function refreshGoals() {
    await refresh()
  }

  function onGoalCreated() {
    if (suggestedEventGoal.value) {
      acceptedSuggestionKeys.value = [...acceptedSuggestionKeys.value, suggestedEventGoal.value.key]
    }
    refreshGoals()
    closeWizard()
  }

  function onGoalUpdated() {
    refreshGoals()
    closeWizard()
  }

  function deleteGoal(id: string) {
    goalToDelete.value = id
    showDeleteModal.value = true
  }

  async function confirmDelete() {
    if (!goalToDelete.value || deleting.value) return
    deleting.value = true

    try {
      await $fetch<any, string & {}>(`/api/goals/${goalToDelete.value}`, {
        method: 'DELETE',
        timeout: 60_000
      })
      refreshGoals()
      showDeleteModal.value = false
      goalToDelete.value = null
      toast.add({
        title: t.value('page_toast_deleted'),
        color: 'success'
      })
    } catch (error) {
      toast.add({
        title: t.value('page_toast_error'),
        description: serverError(error) || t.value('page_toast_delete_failed'),
        color: 'error'
      })
    } finally {
      deleting.value = false
    }
  }

  // AI Suggestions
  async function generateSuggestions() {
    suggestionsLoading.value = true
    suggestions.value = null
    acceptedSuggestionKeys.value = []
    acceptingSuggestionKeys.value = []
    suggestedGoalIds.clear()
    showSuggestions.value = true

    try {
      const result = await $fetch<any, string & {}>('/api/goals/suggest', { method: 'POST' })
      refreshRuns()

      toast.add({
        title: t.value('page_toast_generating'),
        description: result.message,
        color: 'primary'
      })
    } catch (error) {
      toast.add({
        title: t.value('page_toast_error'),
        description: serverError(error) || t.value('page_toast_generate_failed'),
        color: 'error'
      })
      suggestionsLoading.value = false
    }
  }

  // Goal Review
  async function reviewGoals() {
    if (activeGoals.value.length === 0) {
      toast.add({
        title: t.value('page_toast_no_active'),
        description: t.value('page_toast_no_active_desc'),
        color: 'warning'
      })
      return
    }

    reviewLoading.value = true
    review.value = null
    showReview.value = true

    try {
      const result = await $fetch<any, string & {}>('/api/goals/review', { method: 'POST' })
      refreshRuns()

      toast.add({
        title: t.value('page_toast_reviewing'),
        description: result.message,
        color: 'primary'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('page_toast_error'),
        description: serverError(error) || t.value('page_toast_review_request_failed'),
        color: 'error'
      })
      reviewLoading.value = false
    }
  }

  // One goal per suggestion, also when it is accepted again after a lost answer.
  const suggestedGoalIds = new Map<string, string>()

  async function acceptSuggestion(suggestion: any, index: number) {
    const suggestionKey = getSuggestionKey(index)
    if (acceptingSuggestionKeys.value.includes(suggestionKey)) return

    // An event goal needs an event, which the athlete picks in the wizard
    if (suggestion.type === 'EVENT') {
      suggestedEventGoal.value = {
        key: suggestionKey,
        title: suggestion.title,
        description: suggestion.description,
        priority: suggestion.priority,
        rationale: suggestion.rationale,
        metric: suggestion.metric,
        currentValue: suggestion.currentValue,
        targetValue: suggestion.targetValue
      }
      openNewGoal()
      return
    }

    acceptingSuggestionKeys.value = [...acceptingSuggestionKeys.value, suggestionKey]

    const goalId = suggestedGoalIds.get(suggestionKey) ?? safeRandomUUID()
    suggestedGoalIds.set(suggestionKey, goalId)

    try {
      await $fetch<any, string & {}>('/api/goals', {
        method: 'POST',
        body: {
          id: goalId,
          type: suggestion.type,
          title: suggestion.title,
          description: suggestion.description,
          metric: suggestion.metric,
          currentValue: suggestion.currentValue,
          targetValue: suggestion.targetValue,
          startValue: suggestion.currentValue,
          targetDate: suggestion.targetDate,
          priority: suggestion.priority,
          aiContext: suggestion.rationale
        }
      })

      await refreshGoals()
      acceptedSuggestionKeys.value = [...acceptedSuggestionKeys.value, suggestionKey]

      toast.add({
        title: t.value('page_toast_created'),
        description: t.value('page_toast_created_desc', { title: suggestion.title }),
        color: 'success'
      })
    } catch (error) {
      toast.add({
        title: t.value('page_toast_error'),
        description: serverError(error) || t.value('page_toast_create_failed'),
        color: 'error'
      })
    } finally {
      acceptingSuggestionKeys.value = acceptingSuggestionKeys.value.filter(
        (key) => key !== suggestionKey
      )
    }
  }

  useHead(
    computed(() => ({
      title: t.value('page_title'),
      meta: [{ name: 'description', content: t.value('page_meta_description') }]
    }))
  )
</script>

<template>
  <UDashboardPanel id="goals">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }" :title="t('page_title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <ClientOnly>
            <DashboardTriggerMonitorButton />
          </ClientOnly>
          <UButton
            v-if="!showWizard"
            color="primary"
            variant="solid"
            icon="i-ph-plus-bold"
            size="sm"
            @click="
              () => {
                void openNewGoal()
              }
            "
          >
            <span class="hidden sm:inline">{{ t('page_add') }}</span>
            <span class="sm:hidden">{{ t('page_add_short') }}</span>
          </UButton>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-4 sm:space-y-6">
        <!-- Page Header -->
        <div v-if="!showWizard" class="flex flex-wrap items-center justify-between gap-3">
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
            {{ t('page_title') }}
          </h1>
          <div class="flex gap-2">
            <UButton
              color="neutral"
              variant="outline"
              icon="i-ph-sparkle-bold"
              size="sm"
              :loading="suggestionsLoading"
              @click="
                () => {
                  void generateSuggestions()
                }
              "
            >
              {{ t('page_ai_suggest') }}
            </UButton>
            <UButton
              v-if="activeGoals.length > 0"
              color="neutral"
              variant="outline"
              icon="i-ph-seal-check-bold"
              size="sm"
              :loading="reviewLoading"
              @click="
                () => {
                  void reviewGoals()
                }
              "
            >
              {{ t('page_review') }}
            </UButton>
          </div>
        </div>

        <div class="space-y-6">
          <!-- AI Suggestions Section -->
          <UCard
            v-if="showSuggestions && !showWizard"
            :ui="{ ...mobileListCardUi, body: 'p-4 sm:p-5', header: 'px-4 py-4 sm:px-5' }"
            class="overflow-hidden bg-default"
          >
            <template #header>
              <div class="flex items-center justify-between">
                <div class="flex items-center gap-2">
                  <UIcon name="i-ph-sparkle-bold" class="w-5 h-5 text-primary" />
                  <h2 class="text-base font-semibold text-highlighted">
                    {{ t('page_suggestions_title') }}
                  </h2>
                </div>
                <UButton
                  :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
                  icon="i-ph-x-bold"
                  variant="ghost"
                  size="sm"
                  @click="
                    () => {
                      showSuggestions = false
                    }
                  "
                />
              </div>
            </template>

            <div v-if="suggestionsLoading" class="space-y-4">
              <div class="flex items-center gap-3">
                <UIcon name="i-ph-circle-notch-bold" class="w-5 h-5 animate-spin text-primary" />
                <p class="text-sm text-muted">
                  {{ t('page_suggestions_loading') }}
                </p>
              </div>
              <USkeleton v-for="i in 3" :key="i" class="h-32 w-full" />
            </div>

            <div v-else-if="suggestions" class="space-y-6">
              <div v-if="suggestions.executive_summary" class="backdrop-blur">
                <div class="flex items-start gap-3">
                  <UIcon name="i-ph-sparkle-bold" class="size-5 shrink-0 text-muted mt-0.5" />
                  <div class="space-y-1">
                    <p class="text-xs font-semibold text-primary">
                      {{ t('page_ai_readout') }}
                    </p>
                    <p class="text-sm leading-6 text-default">
                      {{ suggestions.executive_summary }}
                    </p>
                  </div>
                </div>
              </div>

              <div v-if="visibleSuggestions.length > 0" class="space-y-4">
                <div class="flex items-center justify-between gap-3">
                  <h3 class="text-sm font-semibold text-highlighted">
                    {{ t('page_suggested_goals') }}
                  </h3>
                  <UBadge color="neutral" variant="soft">
                    {{ t('page_to_review', { count: visibleSuggestions.length }) }}
                  </UBadge>
                </div>

                <TransitionGroup name="suggestion-card" tag="div" class="grid gap-4 lg:grid-cols-2">
                  <div
                    v-for="{ suggestion, index } in visibleSuggestions"
                    :key="getSuggestionKey(index)"
                    class="group relative overflow-hidden transition-all duration-300 hover:-translate-y-0.5 hover:"
                  >
                    <div class="space-y-4">
                      <div class="flex items-start justify-between gap-4">
                        <div class="space-y-3">
                          <div class="flex flex-wrap items-center gap-2">
                            <UBadge :color="getPriorityColor(suggestion.priority)" size="xs">
                              {{ enumLabel('priority', suggestion.priority) }}
                            </UBadge>
                            <UBadge color="neutral" variant="soft" size="xs">
                              {{ formatGoalType(suggestion.type) }}
                            </UBadge>
                            <UBadge :color="getDifficultyColor(suggestion.difficulty)" size="xs">
                              {{ enumLabel('difficulty', suggestion.difficulty) }}
                            </UBadge>
                          </div>

                          <div class="space-y-1">
                            <h4 class="text-lg font-semibold text-highlighted">
                              {{ suggestion.title }}
                            </h4>
                            <p class="text-sm leading-6 text-toned">
                              {{ suggestion.description }}
                            </p>
                          </div>
                        </div>

                        <UButton
                          color="primary"
                          size="sm"
                          variant="solid"
                          icon="i-ph-plus-bold"
                          :loading="isAcceptingSuggestion(index)"
                          @click="
                            () => {
                              void acceptSuggestion(suggestion, index)
                            }
                          "
                        >
                          {{ t('page_accept') }}
                        </UButton>
                      </div>

                      <div class="rounded-xl bg-muted p-4">
                        <p class="text-xs font-semibold text-primary">
                          {{ t('page_why_goal') }}
                        </p>
                        <p class="mt-2 text-sm leading-6 text-default">
                          {{ suggestion.rationale }}
                        </p>
                      </div>

                      <div class="grid gap-3 sm:grid-cols-2">
                        <div v-if="formatSuggestionTarget(suggestion)">
                          <p class="text-xs font-medium text-muted">
                            {{ t('page_target') }}
                          </p>
                          <p class="mt-1 text-sm font-medium text-highlighted">
                            {{ formatSuggestionTarget(suggestion) }}
                          </p>
                        </div>

                        <div v-if="suggestion.timeframe_weeks">
                          <p class="text-xs font-medium text-muted">
                            {{ t('page_timeframe') }}
                          </p>
                          <p class="mt-1 text-sm font-medium text-highlighted">
                            {{ t('page_weeks', { count: suggestion.timeframe_weeks }) }}
                          </p>
                        </div>
                      </div>

                      <div
                        v-if="
                          suggestion.prerequisites?.length || suggestion.success_indicators?.length
                        "
                        class="grid gap-3 lg:grid-cols-2"
                      >
                        <div v-if="suggestion.prerequisites?.length">
                          <p class="text-xs font-medium text-muted">
                            {{ t('page_prerequisites') }}
                          </p>
                          <div class="mt-2 flex flex-wrap gap-2">
                            <UBadge
                              v-for="(prereq, i) in suggestion.prerequisites"
                              :key="i"
                              color="neutral"
                              variant="subtle"
                            >
                              {{ prereq }}
                            </UBadge>
                          </div>
                        </div>

                        <div
                          v-if="suggestion.success_indicators?.length"
                          class="rounded-xl bg-muted p-3"
                        >
                          <p class="text-xs font-semibold text-success">
                            {{ t('page_on_track_signals') }}
                          </p>
                          <div class="mt-2 space-y-1.5">
                            <p
                              v-for="(indicator, i) in suggestion.success_indicators"
                              :key="i"
                              class="text-sm text-default"
                            >
                              {{ indicator }}
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </TransitionGroup>
              </div>

              <div v-else class="text-center py-8 text-muted">
                <p>
                  {{
                    acceptedSuggestionKeys.length > 0
                      ? t('page_suggestions_handled')
                      : t('page_suggestions_none')
                  }}
                </p>
              </div>
            </div>
          </UCard>

          <!-- Goal Review Section -->
          <UCard
            v-if="showReview && !showWizard"
            :ui="{ ...mobileListCardUi, body: 'p-4 sm:p-5', header: 'px-4 py-4 sm:px-5' }"
            class="overflow-hidden bg-default"
          >
            <template #header>
              <div class="flex items-center justify-between">
                <div class="flex items-center gap-2">
                  <UIcon name="i-ph-seal-check-bold" class="w-5 h-5 text-primary" />
                  <h2 class="text-base font-semibold text-highlighted">
                    {{ t('page_review_title') }}
                  </h2>
                </div>
                <UButton
                  :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
                  icon="i-ph-x-bold"
                  variant="ghost"
                  size="sm"
                  @click="
                    () => {
                      showReview = false
                    }
                  "
                />
              </div>
            </template>

            <div v-if="reviewLoading" class="space-y-4">
              <div class="flex items-center gap-3">
                <UIcon name="i-ph-circle-notch-bold" class="w-5 h-5 animate-spin text-primary" />
                <p class="text-sm text-muted">
                  {{ t('page_review_loading') }}
                </p>
              </div>
              <USkeleton v-for="i in 2" :key="i" class="h-32 w-full" />
            </div>

            <div v-else-if="review" class="space-y-6">
              <div v-if="review.overall_assessment" class="space-y-3">
                <div class="flex flex-wrap items-center gap-2">
                  <UBadge :color="getGoalBalanceColor(review.overall_assessment.goal_balance)">
                    {{ enumLabel('balance', review.overall_assessment.goal_balance) }}
                  </UBadge>
                  <UBadge
                    :color="getAlignmentColor(review.overall_assessment.alignment_with_profile)"
                  >
                    {{
                      t('page_alignment', {
                        value: enumLabel(
                          'alignment',
                          review.overall_assessment.alignment_with_profile
                        )
                      })
                    }}
                  </UBadge>
                </div>

                <div class="backdrop-blur">
                  <div class="flex items-start gap-3">
                    <UIcon
                      name="i-ph-shield-check-bold"
                      class="size-5 shrink-0 text-muted mt-0.5"
                    />
                    <div class="space-y-1">
                      <p class="text-xs font-semibold text-success">
                        {{ t('page_overall_assessment') }}
                      </p>
                      <p class="text-sm leading-6 text-default">
                        {{ review.overall_assessment.summary }}
                      </p>
                    </div>
                  </div>
                </div>

                <div
                  v-if="review.overall_assessment.key_concerns?.length"
                  class="rounded-xl bg-warning/5 p-4"
                >
                  <p class="text-xs font-semibold text-warning">
                    {{ t('page_key_concerns') }}
                  </p>
                  <div class="mt-3 flex flex-wrap gap-2">
                    <UBadge
                      v-for="(concern, i) in review.overall_assessment.key_concerns"
                      :key="i"
                      color="warning"
                      variant="subtle"
                    >
                      {{ concern }}
                    </UBadge>
                  </div>
                </div>
              </div>

              <div v-if="review.goal_reviews?.length > 0" class="space-y-4">
                <div class="flex items-center justify-between gap-3">
                  <h3 class="text-sm font-semibold text-highlighted">
                    {{ t('page_individual_reviews') }}
                  </h3>
                  <UBadge color="neutral" variant="soft">
                    {{ t('page_reviewed', { count: review.goal_reviews.length }) }}
                  </UBadge>
                </div>

                <div class="grid gap-4 lg:grid-cols-2">
                  <div
                    v-for="(goalReview, index) in review.goal_reviews"
                    :key="index"
                    class="relative overflow-hidden"
                  >
                    <div class="space-y-4">
                      <div class="space-y-3">
                        <div class="flex flex-wrap items-center gap-2">
                          <UBadge :color="getAssessmentColor(goalReview.assessment)" size="xs">
                            {{ enumLabel('assessment', goalReview.assessment) }}
                          </UBadge>
                          <UBadge
                            v-if="goalReview.support_needed?.length"
                            color="neutral"
                            variant="soft"
                            size="xs"
                          >
                            {{
                              t('page_support_areas', { count: goalReview.support_needed.length })
                            }}
                          </UBadge>
                        </div>

                        <div class="space-y-1">
                          <h4 class="text-lg font-semibold text-highlighted">
                            {{ goalReview.title }}
                          </h4>
                          <p class="text-sm leading-6 text-toned">
                            {{ goalReview.rationale }}
                          </p>
                        </div>
                      </div>

                      <div v-if="goalReview.progress_analysis">
                        <p class="text-xs font-semibold text-default">
                          {{ t('page_progress_read') }}
                        </p>
                        <p class="mt-2 text-sm leading-6 text-default">
                          {{ goalReview.progress_analysis }}
                        </p>
                      </div>

                      <div
                        v-if="
                          goalReview.suggested_adjustments?.targetValue ||
                          goalReview.suggested_adjustments?.targetDate ||
                          goalReview.suggested_adjustments?.priority ||
                          adjustmentReason(goalReview.suggested_adjustments)
                        "
                        class="grid gap-3 sm:grid-cols-2"
                      >
                        <div v-if="goalReview.suggested_adjustments?.targetValue">
                          <p class="text-xs font-medium text-muted">
                            {{ t('page_suggested_target') }}
                          </p>
                          <p class="mt-1 text-sm font-medium text-highlighted">
                            {{ goalReview.suggested_adjustments.targetValue }}
                          </p>
                        </div>
                        <div v-if="goalReview.suggested_adjustments?.targetDate">
                          <p class="text-xs font-medium text-muted">
                            {{ t('page_suggested_date') }}
                          </p>
                          <p class="mt-1 text-sm font-medium text-highlighted">
                            {{ goalReview.suggested_adjustments.targetDate }}
                          </p>
                        </div>
                        <div v-if="goalReview.suggested_adjustments?.priority">
                          <p class="text-xs font-medium text-muted">
                            {{ t('page_priority_shift') }}
                          </p>
                          <p class="mt-1 text-sm font-medium text-highlighted">
                            {{ enumLabel('priority', goalReview.suggested_adjustments.priority) }}
                          </p>
                        </div>
                        <div
                          v-if="adjustmentReason(goalReview.suggested_adjustments)"
                          class="rounded-xl bg-muted p-3 sm:col-span-2"
                        >
                          <p class="text-xs font-semibold text-primary">
                            {{ t('page_adjustment_reasoning') }}
                          </p>
                          <p class="mt-2 text-sm leading-6 text-default">
                            {{ adjustmentReason(goalReview.suggested_adjustments) }}
                          </p>
                        </div>
                      </div>

                      <div
                        v-if="
                          goalReview.recommendations?.length ||
                          goalReview.risks?.length ||
                          goalReview.support_needed?.length
                        "
                        class="grid gap-3"
                      >
                        <div
                          v-if="goalReview.recommendations?.length"
                          class="rounded-xl bg-muted p-4"
                        >
                          <p class="text-xs font-semibold text-success">
                            {{ t('page_recommendations') }}
                          </p>
                          <div class="mt-2 space-y-1.5">
                            <p
                              v-for="(rec, i) in goalReview.recommendations"
                              :key="i"
                              class="text-sm text-default"
                            >
                              {{ rec }}
                            </p>
                          </div>
                        </div>

                        <div v-if="goalReview.risks?.length" class="rounded-xl bg-warning/5 p-4">
                          <p class="text-xs font-semibold text-warning">
                            {{ t('page_risks') }}
                          </p>
                          <div class="mt-2 flex flex-wrap gap-2">
                            <UBadge
                              v-for="(risk, i) in goalReview.risks"
                              :key="i"
                              color="warning"
                              variant="subtle"
                            >
                              {{ risk }}
                            </UBadge>
                          </div>
                        </div>

                        <div v-if="goalReview.support_needed?.length">
                          <p class="text-xs font-medium text-muted">
                            {{ t('page_support_needed') }}
                          </p>
                          <div class="mt-2 flex flex-wrap gap-2">
                            <UBadge
                              v-for="(support, i) in goalReview.support_needed"
                              :key="i"
                              color="neutral"
                              variant="subtle"
                            >
                              {{ support }}
                            </UBadge>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div v-if="review.action_plan" class="rounded-xl bg-muted p-5">
                <div class="flex items-center gap-3">
                  <UIcon name="i-ph-map-trifold-bold" class="size-5 shrink-0 text-muted" />
                  <div>
                    <p class="text-xs font-semibold text-success">
                      {{ t('page_action_plan') }}
                    </p>
                    <p class="text-sm text-default">
                      {{ t('page_action_plan_desc') }}
                    </p>
                  </div>
                </div>

                <div class="mt-4 grid gap-3 lg:grid-cols-2">
                  <div v-if="review.action_plan.immediate_actions?.length">
                    <p class="text-xs font-medium text-muted">
                      {{ t('page_immediate_actions') }}
                    </p>
                    <div class="mt-2 space-y-1.5">
                      <p
                        v-for="(action, i) in review.action_plan.immediate_actions"
                        :key="i"
                        class="text-sm text-default"
                      >
                        {{ action }}
                      </p>
                    </div>
                  </div>

                  <div v-if="review.action_plan.goals_to_adjust?.length">
                    <p class="text-xs font-medium text-muted">
                      {{ t('page_goals_to_adjust') }}
                    </p>
                    <div class="mt-2 flex flex-wrap gap-2">
                      <UBadge
                        v-for="(goal, i) in review.action_plan.goals_to_adjust"
                        :key="i"
                        color="primary"
                        variant="subtle"
                      >
                        {{ goal }}
                      </UBadge>
                    </div>
                  </div>

                  <div v-if="review.action_plan.goals_to_pause?.length">
                    <p class="text-xs font-medium text-muted">
                      {{ t('page_goals_to_pause') }}
                    </p>
                    <div class="mt-2 flex flex-wrap gap-2">
                      <UBadge
                        v-for="(goal, i) in review.action_plan.goals_to_pause"
                        :key="i"
                        color="warning"
                        variant="subtle"
                      >
                        {{ goal }}
                      </UBadge>
                    </div>
                  </div>

                  <div v-if="review.action_plan.new_goals_to_consider?.length">
                    <p class="text-xs font-medium text-muted">
                      {{ t('page_new_goals') }}
                    </p>
                    <div class="mt-2 space-y-1.5">
                      <p
                        v-for="(goal, i) in review.action_plan.new_goals_to_consider"
                        :key="i"
                        class="text-sm text-default"
                      >
                        {{ goal }}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </UCard>

          <div v-if="showWizard">
            <EventGoalWizard
              :goal="editingGoal"
              :live-values="data?.liveValues"
              :prefill="suggestedEventGoal"
              @close="closeWizard"
              @created="onGoalCreated"
              @updated="onGoalUpdated"
            />
          </div>

          <div v-if="loading" class="space-y-3 sm:space-y-4">
            <USkeleton v-for="i in 2" :key="i" class="h-32 w-full rounded-xl" />
          </div>

          <div
            v-else-if="goalsError && !showWizard"
            class="rounded-xl border border-default bg-default p-6 text-center space-y-3"
          >
            <p class="text-base font-semibold text-highlighted">
              {{ $t({ key: 'error_page_failed_title', ns: 'common' }) }}
            </p>
            <p class="text-sm text-muted">
              {{ $t({ key: 'please_try_again', ns: 'common' }) }}
            </p>
            <UButton color="neutral" variant="outline" size="sm" @click="() => refresh()">
              {{ $t({ key: 'retry', ns: 'common' }) }}
            </UButton>
          </div>

          <UiEmptyState
            v-else-if="goals.length === 0 && !showWizard"
            icon="i-ph-trophy-bold"
            :title="t('page_empty_title')"
            :description="t('page_empty_desc')"
          >
            <UButton
              icon="i-ph-plus-bold"
              @click="
                () => {
                  void openNewGoal()
                }
              "
            >
              {{ t('page_create_first') }}
            </UButton>
          </UiEmptyState>

          <div
            v-else-if="!showWizard"
            class="grid grid-cols-1 items-start md:grid-cols-2 lg:grid-cols-3 gap-3 md:gap-4"
          >
            <GoalCard
              v-for="goal in goals"
              :key="goal.id"
              :goal="goal"
              @edit="handleEdit"
              @delete="deleteGoal"
            />
          </div>

          <!-- Delete Confirmation Modal -->
          <UiSaveModal
            v-model:open="showDeleteModal"
            :saving="deleting"
            :title="t('page_delete_title')"
            :description="t('page_delete_desc')"
            :ui="{ footer: 'justify-end' }"
          >
            <template #footer>
              <UButton
                :label="t('page_cancel')"
                variant="outline"
                color="neutral"
                @click="
                  () => {
                    showDeleteModal = false
                  }
                "
              />
              <UButton
                :loading="deleting"
                :label="t('page_delete_confirm')"
                color="error"
                @click="
                  () => {
                    void confirmDelete()
                  }
                "
              />
            </template>
          </UiSaveModal>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>

<style scoped>
  .suggestion-card-enter-active,
  .suggestion-card-leave-active {
    transition:
      opacity 0.28s ease,
      transform 0.28s ease;
  }

  .suggestion-card-enter-from,
  .suggestion-card-leave-to {
    opacity: 0;
    transform: translateY(10px) scale(0.98);
  }

  .suggestion-card-move {
    transition: transform 0.28s ease;
  }
</style>
