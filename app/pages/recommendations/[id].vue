<template>
  <UDashboardPanel id="recommendation-detail">
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <UiBackButton to="/recommendations" />
        </template>
        <template #right>
          <div v-if="rec" class="flex items-center gap-2">
            <UButton
              icon="i-ph-chat-circle-dots-bold"
              color="primary"
              variant="solid"
              size="sm"
              @click="
                () => {
                  void chatAboutRecommendation()
                }
              "
            >
              <span class="hidden sm:inline">{{ t('detail_chat_about') }}</span>
              <span class="sm:hidden">{{ t('detail_chat') }}</span>
            </UButton>
            <!-- Only active recommendations are in focus -->
            <UButton
              v-if="rec.status === 'ACTIVE' || rec.isPinned"
              :aria-label="
                rec.isPinned
                  ? $t({ key: 'a11y_unpin', ns: 'common' })
                  : $t({ key: 'a11y_pin', ns: 'common' })
              "
              :icon="rec.isPinned ? 'i-ph-push-pin-fill' : 'i-ph-push-pin-bold'"
              :color="rec.isPinned ? 'primary' : 'neutral'"
              variant="ghost"
              @click="
                () => {
                  void togglePin()
                }
              "
            />
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-4xl">
        <UiPageSkeleton v-if="pending" title :cards="1" />

        <div v-else-if="rec" class="space-y-6 sm:space-y-8">
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
            {{ rec.title }}
          </h1>

          <!-- Main Content Section -->
          <div>
            <div class="space-y-4 sm:space-y-6">
              <UCard>
                <template #header>
                  <div class="flex items-start justify-between gap-3">
                    <div class="flex flex-wrap items-center gap-2">
                      <UBadge :color="priorityColor" variant="subtle">
                        {{ formatPriority(rec.priority) }}
                      </UBadge>
                      <UBadge color="neutral" variant="soft">
                        {{ recommendationTopic(rec) }}
                      </UBadge>
                      <UBadge v-if="rec.period" color="neutral" variant="soft">
                        {{ t('detail_days', { count: rec.period }) }}
                      </UBadge>
                    </div>
                    <div class="shrink-0 whitespace-nowrap pt-0.5 text-xs text-muted">
                      <span class="hidden sm:inline">{{ t('detail_generated') }}</span>
                      {{ formatShortDate(rec.generatedAt) }}
                    </div>
                  </div>
                </template>

                <div class="prose dark:prose-invert max-w-none text-default">
                  <p class="whitespace-pre-line text-base leading-relaxed">
                    <GlossaryText :text="rec.description" />
                  </p>
                </div>

                <template #footer>
                  <div class="flex flex-wrap items-center gap-2">
                    <template v-if="rec.status === 'ACTIVE'">
                      <UButton
                        color="primary"
                        icon="i-ph-check-bold"
                        @click="
                          () => {
                            void updateStatus('COMPLETED')
                          }
                        "
                      >
                        {{ t('detail_mark_complete') }}
                      </UButton>
                      <UButton
                        color="neutral"
                        variant="ghost"
                        @click="
                          () => {
                            void updateStatus('DISMISSED')
                          }
                        "
                      >
                        {{ t('detail_dismiss') }}
                      </UButton>
                    </template>
                    <UBadge v-else color="neutral" variant="soft">
                      {{ formatStatus(rec.status) }}
                    </UBadge>
                    <UButton
                      v-if="!rec.implementationGuide"
                      icon="i-ph-sparkle-bold"
                      color="neutral"
                      variant="outline"
                      :loading="generatingGuide"
                      @click="
                        () => {
                          void generateGuide()
                        }
                      "
                    >
                      {{ t('detail_generate_plan') }}
                    </UButton>
                    <AiFeedback
                      v-if="rec.llmUsageId"
                      :llm-usage-id="rec.llmUsageId"
                      :initial-feedback="rec.feedback"
                      :initial-feedback-text="rec.feedbackText"
                      class="ml-auto"
                    />
                  </div>
                </template>
              </UCard>

              <!-- Action Plan / Implementation Guide -->
              <div v-if="rec.implementationGuide" class="space-y-4">
                <h2 class="text-base font-semibold text-highlighted flex items-center gap-2">
                  <UIcon name="i-ph-clipboard-text-bold" class="w-6 h-6 text-primary" />
                  {{ t('detail_action_plan') }}
                </h2>

                <div class="grid gap-3 sm:gap-6">
                  <!-- Strategy Summary -->
                  <UCard>
                    <h3 class="text-sm font-semibold text-highlighted mb-2 flex items-center gap-2">
                      <UIcon name="i-ph-lightbulb-bold" class="w-5 h-5 text-primary" />
                      {{ t('detail_strategy') }}
                    </h3>
                    <p class="text-default leading-relaxed">
                      <GlossaryText :text="rec.implementationGuide.strategy_summary" />
                    </p>
                  </UCard>

                  <!-- Key Actions -->
                  <div class="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">
                    <UCard class="h-full">
                      <h3
                        class="text-sm font-semibold text-highlighted mb-3 flex items-center gap-2"
                      >
                        <UIcon name="i-ph-play-circle-bold" class="w-5 h-5 text-primary" />
                        {{ t('detail_key_actions') }}
                      </h3>
                      <ul class="space-y-2">
                        <li
                          v-for="(action, i) in rec.implementationGuide.key_actions"
                          :key="i"
                          class="flex items-start gap-2 text-sm text-default"
                        >
                          <span class="font-semibold text-primary">{{ Number(i) + 1 }}.</span>
                          <GlossaryText :text="action" />
                        </li>
                      </ul>
                    </UCard>

                    <UCard class="h-full">
                      <h3
                        class="text-sm font-semibold text-highlighted mb-3 flex items-center gap-2"
                      >
                        <UIcon name="i-ph-sparkle-bold" class="w-5 h-5 text-primary" />
                        {{ t('detail_pro_tips') }}
                      </h3>
                      <ul class="space-y-2">
                        <li
                          v-for="(tip, i) in rec.implementationGuide.tips_and_tricks"
                          :key="i"
                          class="flex items-start gap-2 text-sm text-default"
                        >
                          <UIcon
                            name="i-ph-check-circle-bold"
                            class="w-4 h-4 text-muted mt-0.5 shrink-0"
                          />
                          <GlossaryText :text="tip" />
                        </li>
                      </ul>
                    </UCard>
                  </div>

                  <!-- Pitfalls & Metrics -->
                  <div class="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">
                    <UCard>
                      <h3
                        class="text-sm font-semibold text-highlighted mb-3 flex items-center gap-2"
                      >
                        <UIcon name="i-ph-warning-bold" class="w-5 h-5 text-error" />
                        {{ t('detail_watch_out') }}
                      </h3>
                      <ul class="space-y-2">
                        <li
                          v-for="(pitfall, i) in rec.implementationGuide.common_pitfalls"
                          :key="i"
                          class="flex items-start gap-2 text-sm text-default"
                        >
                          <UIcon name="i-ph-x-bold" class="w-4 h-4 text-muted mt-0.5 shrink-0" />
                          <GlossaryText :text="pitfall" />
                        </li>
                      </ul>
                    </UCard>

                    <UCard>
                      <h3
                        class="text-sm font-semibold text-highlighted mb-3 flex items-center gap-2"
                      >
                        <UIcon name="i-ph-chart-bar-bold" class="w-5 h-5 text-primary" />
                        {{ t('detail_success_indicators') }}
                      </h3>
                      <ul class="space-y-2">
                        <li
                          v-for="(metric, i) in rec.implementationGuide.success_metrics"
                          :key="i"
                          class="flex items-start gap-2 text-sm text-default"
                        >
                          <UIcon
                            name="i-ph-trend-up-bold"
                            class="w-4 h-4 text-success mt-0.5 shrink-0"
                          />
                          <GlossaryText :text="metric" />
                        </li>
                      </ul>
                    </UCard>
                  </div>

                  <!-- AI Feedback -->
                  <div
                    v-if="rec.implementationGuide.llmUsageId"
                    class="flex justify-end px-1 pt-2 border-t border-default"
                  >
                    <AiFeedback
                      :llm-usage-id="rec.implementationGuide.llmUsageId"
                      :initial-feedback="rec.implementationGuide.feedback"
                      :initial-feedback-text="rec.implementationGuide.feedbackText"
                    />
                  </div>
                </div>
              </div>

              <!-- Evolution History -->
              <div v-if="sortedHistory.length > 0" class="space-y-4">
                <h2 class="text-base font-semibold text-highlighted">
                  {{ t('detail_history') }}
                </h2>
                <div class="relative ml-4 pl-6 border-l-2 border-default space-y-8">
                  <div v-for="(item, idx) in sortedHistory" :key="idx" class="relative">
                    <div
                      class="absolute -left-[29px] top-1.5 w-3.5 h-3.5 rounded-full border-2 border-(--ui-bg) bg-accented"
                    ></div>

                    <div class="bg-muted rounded-xl p-5 space-y-3">
                      <div class="flex items-center justify-between">
                        <span class="text-xs tabular-nums text-muted">
                          {{ formatDate(item.date) }}
                        </span>
                        <UBadge color="neutral" variant="outline" size="xs">
                          {{ t('detail_previous_version') }}
                        </UBadge>
                      </div>

                      <div
                        v-if="item.reason"
                        class="text-sm font-semibold text-primary flex items-center gap-1.5"
                      >
                        <UIcon name="i-ph-sparkle-bold" class="w-4 h-4" />
                        {{ t('detail_update_reason') }} <GlossaryText :text="item.reason" />
                      </div>

                      <div>
                        <div class="font-semibold text-highlighted text-base">
                          {{ item.title }}
                        </div>
                        <div class="text-sm text-toned mt-2 whitespace-pre-wrap">
                          <GlossaryText :text="item.description" />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div v-else class="text-center py-20">
          <UIcon name="i-ph-warning-circle-bold" class="w-12 h-12 mx-auto text-muted mb-4" />
          <h2 class="text-lg font-semibold text-highlighted mb-2">
            {{ t('detail_not_found_title') }}
          </h2>
          <p class="text-muted mb-6">{{ t('detail_not_found_description') }}</p>
          <UButton to="/recommendations"> {{ t('detail_go_back') }} </UButton>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { generationOutcome, GENERATION_FAILURE_STATUSES } from '~/utils/generation-outcome'

  definePageMeta({
    middleware: 'auth'
  })

  const { recommendationTopic } = useRecommendationTopic()
  const { t } = useTranslate('recommendations')
  const { serverError } = useServerMessage()
  const { t: tGoals } = useTranslate('goals')
  const route = useRoute()
  const recId = computed(() => String(route.params.id || ''))
  const toast = useToast()
  const { formatDate: format, formatShortDate: formatShort } = useFormat()

  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const {
    data: rec,
    pending,
    refresh
  } = (await useAsyncData<any>(
    () => `recommendation-${recId.value}`,
    () => requestFetch(`/api/recommendations/${recId.value}`),
    { watch: [recId] }
  )) as any

  useHead({ title: () => rec.value?.title || t.value('detail_page_title') })

  const formatPriority = (priority: string) =>
    ['high', 'medium', 'low'].includes(priority)
      ? tGoals.value(`card_priority_${priority}`)
      : priority

  const formatStatus = (status: string) =>
    ['ACTIVE', 'COMPLETED', 'DISMISSED'].includes(status)
      ? t.value(`detail_status_${status.toLowerCase()}`)
      : status

  const priorityColor = computed(() => {
    switch (rec.value?.priority) {
      case 'high':
        return 'error'
      case 'medium':
        return 'warning'
      case 'low':
        return 'primary'
      default:
        return 'neutral'
    }
  })

  // Sort descending by date (newest first)
  const sortedHistory = computed(() => [...(rec.value?.history ?? [])].reverse())

  const formatDate = (d: string) => format(d)
  const formatShortDate = (d: string) => formatShort(d)

  // Implementation Guide Logic
  const { showQuotaPaywall } = useQuotaPaywall()
  const generatingGuide = ref(false)

  const guidePoll = useComponentInterval()
  const GUIDE_POLL_MS = 2000
  // The job may take 5 minutes, and may have to wait for others first.
  const GUIDE_WAIT_MS = 10 * 60_000

  async function showGuideOutcome(run: any, updatedRec: any, startedFrom: string) {
    const reason = run?.output?.reason
    const isFailed =
      GENERATION_FAILURE_STATUSES.includes(run?.status) ||
      generationOutcome(run?.output) === 'failed'

    if (reason === 'QUOTA_EXCEEDED') {
      await showQuotaPaywall({
        operation: 'generate_implementation_guide',
        reason: 'quota_exceeded'
      })
      return
    }

    if (!isFailed && updatedRec.implementationGuide) {
      toast.add({ title: t.value('detail_toast_ready'), color: 'success' })
    } else if (reason === 'RECOMMENDATION_CHANGED' || updatedRec.generatedAt !== startedFrom) {
      toast.add({
        title: t.value('detail_toast_guide_changed_title'),
        description: t.value('detail_toast_guide_changed_description'),
        color: 'warning'
      })
    } else {
      toast.add({
        title: t.value('detail_toast_guide_failed_title'),
        description: t.value('detail_toast_guide_failed_description'),
        color: 'error'
      })
    }
  }

  function followGuide(jobId: string, startedFrom: string) {
    const giveUpAt = Date.now() + GUIDE_WAIT_MS
    let isDone = false
    guidePoll.start(async () => {
      let run: any
      let updatedRec: any
      try {
        run = await ($fetch as any)(`/api/runs/${encodeURIComponent(jobId)}`)
      } catch (e: any) {
        // The run has ended and its result was cleared: the recommendation tells how it went
        if ((e?.statusCode ?? e?.status) === 404) run = { status: 'COMPLETED' }
      }
      if (run?.status === 'COMPLETED' || GENERATION_FAILURE_STATUSES.includes(run?.status)) {
        try {
          updatedRec = await ($fetch as any)(`/api/recommendations/${recId.value}`)
        } catch (e) {
          console.error('Failed to load the action plan, trying again', e)
        }
      }
      // A slower answer to an earlier poll
      if (isDone || guidePoll.isDisposed()) return

      if (updatedRec) {
        isDone = true
        guidePoll.stop()
        // In place: a refresh would show the page as loading
        rec.value = updatedRec
        generatingGuide.value = false
        await showGuideOutcome(run, updatedRec, startedFrom)
      } else if (Date.now() >= giveUpAt) {
        isDone = true
        guidePoll.stop()
        generatingGuide.value = false
        toast.add({
          title: t.value('detail_toast_timeout_title'),
          description: t.value('detail_toast_timeout_description'),
          color: 'warning'
        })
      }
    }, GUIDE_POLL_MS)
  }

  async function generateGuide() {
    guidePoll.stop()
    generatingGuide.value = true
    try {
      const startedFrom = rec.value?.generatedAt
      const { jobId } = await $fetch<any, string & {}>(
        `/api/recommendations/${recId.value}/guide`,
        { method: 'POST' }
      )
      // The page may have been left while the request was running
      if (guidePoll.isDisposed()) return

      toast.add({
        title: t.value('detail_toast_generating_title'),
        description: t.value('detail_toast_generating_description'),
        color: 'info',
        icon: 'i-ph-sparkle-bold'
      })
      followGuide(jobId, startedFrom)
    } catch (error: any) {
      generatingGuide.value = false
      if ((error?.statusCode ?? error?.status) === 429) {
        await showQuotaPaywall({
          operation: 'generate_implementation_guide',
          reason: 'quota_exceeded'
        })
        return
      }
      toast.add({ title: t.value('detail_toast_error'), color: 'error' })
    }
  }

  function chatAboutRecommendation() {
    if (!rec.value) return
    navigateTo({
      path: '/chat',
      query: { recommendationId: rec.value.id }
    })
  }

  async function togglePin() {
    if (!rec.value) return
    const newState = !rec.value.isPinned
    const oldState = rec.value.isPinned

    try {
      // Optimistic update
      rec.value.isPinned = newState

      await $fetch<any, string & {}>(`/api/recommendations/${recId.value}`, {
        method: 'PATCH',
        body: { isPinned: newState }
      })

      toast.add({
        title: newState ? t.value('detail_toast_pinned') : t.value('detail_toast_unpinned'),
        color: 'success'
      })
    } catch (e) {
      // Revert on error
      rec.value.isPinned = oldState
      toast.add({ title: t.value('detail_toast_error'), color: 'error' })
    }
  }

  async function updateStatus(status: string) {
    if (!rec.value) return
    const oldStatus = rec.value.status

    try {
      // Optimistic update
      rec.value.status = status

      await $fetch<any, string & {}>(`/api/recommendations/${recId.value}`, {
        method: 'PATCH',
        body: { status, generatedAt: rec.value.generatedAt }
      })

      toast.add({ title: t.value('detail_toast_status_updated'), color: 'success' })
    } catch (e: any) {
      // Revert on error
      rec.value.status = oldStatus
      toast.add({
        title: t.value('detail_toast_error'),
        description: serverError(e),
        color: 'error'
      })
      if ((e?.statusCode ?? e?.status) === 409) await refresh()
    }
  }
</script>
