<template>
  <UDashboardPanel id="recommendations">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <div class="flex items-center gap-3">
            <ClientOnly>
              <DashboardTriggerMonitorButton />
            </ClientOnly>
            <UButton
              v-if="hasRecommendations"
              icon="i-ph-trash-bold"
              color="neutral"
              variant="outline"
              size="sm"
              :loading="clearing"
              @click="
                () => {
                  showClearModal = true
                }
              "
            >
              <span class="hidden sm:inline">{{ t('page_clear_all') }}</span>
              <span class="sm:hidden">{{ t('page_clear') }}</span>
            </UButton>
            <UButton
              icon="i-ph-sparkle-bold"
              color="primary"
              variant="solid"
              size="sm"
              :loading="refreshingAdvice"
              @click="
                () => {
                  void refreshAdvice()
                }
              "
            >
              <span class="hidden sm:inline">{{ t('page_update_recommendations') }}</span>
              <span class="sm:hidden">{{ t('page_update') }}</span>
            </UButton>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-8">
        <!-- Dashboard Branding -->
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
            {{ t('page_title_short') }}
          </h1>
          <UiGarminCredit />
        </div>

        <!-- Pinned / Focus Section -->
        <section v-if="hasRecommendations">
          <h2 class="mb-4 text-lg font-semibold text-highlighted">{{ t('page_focus_area') }}</h2>
          <div
            v-if="sortedPinnedRecs && sortedPinnedRecs.length > 0"
            class="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-4"
          >
            <RecommendationCard
              v-for="rec in sortedPinnedRecs"
              :key="rec.id"
              :recommendation="rec"
              @toggle-pin="togglePin"
              @update-status="updateStatus"
              @rated="onRated"
            />
          </div>
          <p v-else class="text-sm text-muted">
            {{ t('page_pin_hint') }}
          </p>
        </section>

        <!-- Current Advices Section -->
        <section>
          <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 class="text-lg font-semibold text-highlighted">{{ t('page_current') }}</h2>
            <USelectMenu
              v-if="hasRecommendations"
              v-model="selectedCategory"
              :items="categories"
              :placeholder="t('page_all_categories')"
              :aria-label="t('page_all_categories')"
              :ui="{ placeholder: 'text-default' }"
              class="w-48"
              clear
            />
          </div>
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-3 lg:gap-4">
            <div v-if="activePending" class="col-span-full py-8 flex justify-center">
              <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin text-dimmed" />
            </div>
            <div
              v-else-if="activeError"
              class="col-span-full rounded-xl border border-default bg-default p-6 text-center space-y-3"
            >
              <p class="text-base font-semibold text-highlighted">
                {{ $t({ key: 'error_page_failed_title', ns: 'common' }) }}
              </p>
              <p class="text-sm text-muted">
                {{ $t({ key: 'please_try_again', ns: 'common' }) }}
              </p>
              <UButton color="neutral" variant="outline" size="sm" @click="() => refreshAll()">
                {{ $t({ key: 'retry', ns: 'common' }) }}
              </UButton>
            </div>
            <template v-else>
              <UiEmptyState
                v-if="sortedActiveRecs?.length === 0"
                class="col-span-full"
                icon="i-ph-lightbulb-bold"
                :title="t('page_empty')"
              />
              <RecommendationCard
                v-for="rec in sortedActiveRecs"
                :key="rec.id"
                :recommendation="rec"
                @toggle-pin="togglePin"
                @update-status="updateStatus"
                @rated="onRated"
              />
            </template>
          </div>
        </section>

        <!-- History Section -->
        <section v-if="historyRecs.length > 0 || historyPending">
          <div
            data-mouse-shortcut
            class="flex items-center justify-between gap-2 mb-4 pt-4 border-t border-default cursor-pointer select-none"
            @click="
              () => {
                isHistoryOpen = !isHistoryOpen
              }
            "
          >
            <div class="flex items-center gap-2">
              <h2 class="text-lg font-semibold text-highlighted">
                <button type="button" class="text-left" :aria-expanded="isHistoryOpen">
                  {{ t('page_history') }}
                </button>
              </h2>
              <UBadge v-if="historyRecs.length > 0" color="neutral" variant="subtle" size="sm">
                {{ historyData?.total }}
              </UBadge>
            </div>
            <UButton
              :aria-label="$t({ key: 'a11y_toggle', ns: 'common' })"
              color="neutral"
              variant="ghost"
              :icon="isHistoryOpen ? 'i-ph-caret-up-bold' : 'i-ph-caret-down-bold'"
              size="sm"
            />
          </div>

          <div v-if="isHistoryOpen" class="grid grid-cols-1 lg:grid-cols-2 gap-3 lg:gap-4">
            <div
              v-if="historyPending && historyLimit === HISTORY_PAGE_SIZE"
              class="col-span-full py-8 flex justify-center"
            >
              <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin text-dimmed" />
            </div>
            <template v-else>
              <RecommendationCard
                v-for="rec in historyRecs"
                :key="rec.id"
                :recommendation="rec"
                @toggle-pin="togglePin"
                @update-status="updateStatus"
                @rated="onRated"
              />
              <div
                v-if="historyRecs.length < (historyData?.total ?? 0)"
                class="col-span-full flex justify-center"
              >
                <UButton
                  color="neutral"
                  variant="outline"
                  size="sm"
                  :loading="historyPending"
                  @click="
                    () => {
                      historyLimit += HISTORY_PAGE_SIZE
                    }
                  "
                >
                  {{ t('page_history_more') }}
                </UButton>
              </div>
            </template>
          </div>
        </section>

        <!-- Clear Confirmation Modal -->
        <UModal
          v-model:open="showClearModal"
          :title="t('page_clear_modal_heading')"
          :description="t('page_clear_modal_body')"
        >
          <template #footer>
            <UButton
              color="neutral"
              variant="outline"
              @click="
                () => {
                  showClearModal = false
                }
              "
              >{{ t('page_cancel') }}</UButton
            >
            <UButton
              color="error"
              variant="solid"
              :loading="clearing"
              @click="
                () => {
                  void confirmClearAll()
                }
              "
              >{{ t('page_confirm_clear') }}</UButton
            >
          </template>
        </UModal>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { generationOutcome, GENERATION_FAILURE_STATUSES } from '~/utils/generation-outcome'
  import { useTranslate } from '@tolgee/vue'
  import RecommendationCard from '~/components/recommendations/RecommendationCard.vue'

  const { serverError } = useServerMessage()

  definePageMeta({
    middleware: 'auth',
    layout: 'default'
  })

  const { t } = useTranslate('recommendations')

  useHead(() => ({
    title: t.value('page_title'),
    meta: [
      {
        name: 'description',
        content: t.value('page_meta_description')
      }
    ]
  }))

  const toast = useToast()
  const { showQuotaPaywall } = useQuotaPaywall()

  // State
  const isHistoryOpen = ref(false)
  const refreshingAdvice = ref(false) // For Refresh Advice
  const clearing = ref(false)
  const showClearModal = ref(false)
  const selectedCategory = ref<string | undefined>(undefined)

  // Open recommendations are shown in full and sorted here, by priority.
  const OPEN_LIMIT = 1000

  // History grows from the start, so that a restored or new entry cannot shift one past the end.
  const HISTORY_PAGE_SIZE = 50
  const historyLimit = ref(HISTORY_PAGE_SIZE)
  // Together with the category, for a single request.
  watch(
    selectedCategory,
    () => {
      historyLimit.value = HISTORY_PAGE_SIZE
    },
    { flush: 'sync' }
  )

  const { onTaskCompleted, onTaskFailed } = useUserRunsState({ checkOutput: true })
  const { refresh: refreshUserRuns } = useUserRuns()

  // Global listener for ANY recommendation generation completing
  // This works even if the page was refreshed or opened in another tab
  async function finishAdvice(outcome: ReturnType<typeof generationOutcome>, output?: any) {
    // An automatic run over its daily maximum has nothing new to show. A repeated run has: its
    // first attempt saved the recommendations.
    if (outcome === 'skipped' && output?.reason !== 'ALREADY_SAVED') {
      refreshingAdvice.value = false
      return
    }
    if (outcome === 'failed') {
      refreshingAdvice.value = false
      if (output?.reason === 'QUOTA_EXCEEDED') {
        await showQuotaPaywall({ operation: 'generate_recommendations', reason: 'quota_exceeded' })
        return
      }
      toast.add({
        title: t.value('page_toast_update_failed'),
        description: t.value('page_toast_generate_failed'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
      return
    }
    try {
      await refreshAll()
    } finally {
      refreshingAdvice.value = false
    }
    toast.add({
      title: t.value('page_toast_new_title'),
      description: t.value('page_toast_new_description'),
      color: 'success',
      icon: 'i-ph-check-circle-bold'
    })
  }
  onTaskCompleted('generate-recommendations', async (run) => {
    if (!run.resultUnknown) return finishAdvice(generationOutcome(run.output), run.output)
    await refreshAll()
    refreshingAdvice.value = false
  })
  onTaskFailed('generate-recommendations', (run) => finishAdvice('failed', run.output), {
    statuses: GENERATION_FAILURE_STATUSES
  })

  // Fetch categories, pinned, active, and history recommendations in parallel
  const [
    { data: categories, refresh: refreshCategories },
    { data: pinnedRecs, refresh: refreshPinned },
    { data: activeRecs, pending: activePending, error: activeError, refresh: refreshActive },
    { data: historyData, pending: historyPending, refresh: refreshHistory }
  ] = await Promise.all([
    useFetch('/api/recommendations/categories'),
    useFetch('/api/recommendations', {
      query: { view: 'summary', isPinned: true, status: 'ACTIVE', limit: OPEN_LIMIT },
      key: 'pinned-recs'
    }),
    useFetch('/api/recommendations', {
      query: {
        view: 'summary',
        status: 'ACTIVE',
        isPinned: false,
        category: selectedCategory,
        limit: OPEN_LIMIT
      },
      key: 'active-recs',
      watch: [selectedCategory]
    }),
    useFetch('/api/recommendations', {
      query: {
        view: 'summary',
        status: 'CLOSED',
        category: selectedCategory,
        page: 1,
        limit: historyLimit
      },
      lazy: true,
      key: 'history-recs',
      watch: [selectedCategory]
    })
  ])

  // Actions
  async function confirmClearAll() {
    clearing.value = true
    try {
      const res: any = await $fetch<any, string & {}>('/api/recommendations/clear', {
        method: 'DELETE'
      })

      toast.add({
        title: t.value('page_toast_cleared_title'),
        description: t.value('page_toast_cleared_description', { count: res.count }),
        color: 'success'
      })
      showClearModal.value = false
      await refreshAll()
    } catch (error: any) {
      toast.add({
        title: t.value('page_toast_error'),
        description: t.value('page_toast_clear_failed'),
        color: 'error'
      })
    } finally {
      clearing.value = false
    }
  }

  async function refreshAdvice() {
    if (refreshingAdvice.value) return

    refreshingAdvice.value = true
    try {
      const res: any = await $fetch<any, string & {}>('/api/recommendations/generate', {
        method: 'POST'
      })

      toast.add({
        title: t.value('page_toast_started_title'),
        description: t.value('page_toast_started_description'),
        color: 'info',
        icon: 'i-ph-repeat-bold'
      })

      // Refresh global monitor list to show the new run immediately
      refreshUserRuns()
    } catch (error: any) {
      // If 409 (Already running), we should still monitor if we get a jobId
      if (error.statusCode === 409) {
        toast.add({
          title: t.value('page_toast_running_title'),
          description: t.value('page_toast_running_description'),
          color: 'warning'
        })
        // Fallback if no jobId returned, wait a bit and refresh
        setTimeout(refreshAll, 5000)
        refreshingAdvice.value = false
      } else if ((error.statusCode ?? error.status) === 429) {
        refreshingAdvice.value = false
        await showQuotaPaywall({
          operation: 'generate_recommendations',
          reason: 'quota_exceeded'
        })
      } else {
        toast.add({
          title: t.value('page_toast_error'),
          description: serverError(error) || t.value('page_toast_refresh_failed'),
          color: 'error'
        })
        refreshingAdvice.value = false
      }
    }
  }

  // Sorting Logic
  const priorityWeight = (priority: string) => {
    switch (priority?.toLowerCase()) {
      case 'high':
        return 3
      case 'medium':
        return 2
      case 'low':
        return 1
      default:
        return 0
    }
  }

  // A rating belongs to the generation, so it shows on every card of it.
  const ratings = ref<Record<string, { feedback: string; feedbackText: string }>>({})
  function onRated(rec: any, rating: { feedback: string; feedbackText: string }) {
    ratings.value[rec.llmUsageId] = rating
  }
  const withRatings = (recs: any[] | null | undefined): any[] =>
    (recs ?? []).map((rec) => ({ ...rec, ...ratings.value[rec.llmUsageId] }))

  const sortRecommendations = (recs: any[] | null | undefined) => {
    return withRatings(recs).sort((a, b) => {
      // First by priority
      const weightA = priorityWeight(a.priority)
      const weightB = priorityWeight(b.priority)
      if (weightA !== weightB) return weightB - weightA

      // Then by date (newest first)
      return new Date(b.generatedAt).getTime() - new Date(a.generatedAt).getTime()
    })
  }

  const sortedPinnedRecs = computed(() => sortRecommendations(pinnedRecs.value))
  const sortedActiveRecs = computed(() => sortRecommendations(activeRecs.value))
  // A new account has nothing to pin, filter or clear yet.
  const hasRecommendations = computed(() =>
    Boolean(
      selectedCategory.value ||
      sortedPinnedRecs.value?.length ||
      sortedActiveRecs.value?.length ||
      historyRecs.value.length
    )
  )

  // Newest first, as it is loaded, so that older entries are added at the end.
  const historyRecs = computed(() => withRatings(historyData.value?.recommendations))

  async function refreshAll() {
    await Promise.all([refreshPinned(), refreshActive(), refreshHistory(), refreshCategories()])
  }

  async function togglePin(rec: any) {
    const newPinnedState = !rec.isPinned

    try {
      await $fetch<any, string & {}>(`/api/recommendations/${rec.id}`, {
        method: 'PATCH',
        body: { isPinned: newPinnedState }
      })

      toast.add({
        title: newPinnedState ? t.value('page_toast_pinned') : t.value('page_toast_unpinned'),
        color: 'success'
      })
      refreshAll()
    } catch (e) {
      toast.add({ title: t.value('page_toast_update_error'), color: 'error' })
    }
  }

  async function updateStatus(rec: any, status: string) {
    try {
      await $fetch<any, string & {}>(`/api/recommendations/${rec.id}`, {
        method: 'PATCH',
        body: { status, generatedAt: rec.generatedAt }
      })

      let action = t.value('page_toast_updated')
      if (status === 'COMPLETED') action = t.value('page_toast_done')
      else if (status === 'DISMISSED') action = t.value('page_toast_dismissed')
      else if (status === 'ACTIVE') action = t.value('page_toast_restored')

      toast.add({ title: action, color: 'success' })
      await refreshAll()
    } catch (e: any) {
      toast.add({
        title: t.value('page_toast_status_error'),
        description: serverError(e),
        color: 'error'
      })
      if ((e?.statusCode ?? e?.status) === 409) await refreshAll()
    }
  }
</script>
