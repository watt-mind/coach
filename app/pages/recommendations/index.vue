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
              class="font-semibold"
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
              class="font-semibold"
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
        <div class="px-1 sm:px-0">
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
            {{ t('page_title_short') }}
          </h1>
          <UiGarminCredit />
        </div>

        <!-- Pinned / Focus Section -->
        <section v-if="hasRecommendations">
          <div class="flex items-center gap-2 mb-4 px-1 sm:px-0">
            <UIcon name="i-ph-paperclip-bold" class="w-5 h-5 text-primary" />
            <h2 class="text-lg font-semibold text-highlighted">
              {{ t('page_focus_area') }}
            </h2>
          </div>
          <div
            v-if="sortedPinnedRecs && sortedPinnedRecs.length > 0"
            class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 gap-3 md:gap-4"
          >
            <RecommendationCard
              v-for="rec in sortedPinnedRecs"
              :key="rec.id"
              :recommendation="rec"
              @toggle-pin="togglePin"
              @update-status="updateStatus"
            />
          </div>
          <p v-else class="px-1 text-sm text-muted sm:px-0">
            {{ t('page_pin_hint') }}
          </p>
        </section>

        <!-- Filter Toolbar -->
        <div
          v-if="hasRecommendations"
          class="flex items-center justify-between pb-4 border-b border-default px-1 sm:px-0"
        >
          <div class="flex items-center gap-2">
            <USelectMenu
              v-model="selectedCategory"
              :items="categories"
              :placeholder="t('page_all_categories')"
              :aria-label="t('page_all_categories')"
              class="w-48"
              clear
            />
          </div>
        </div>

        <!-- Current Advices Section -->
        <section>
          <div class="flex items-center gap-2 mb-4 px-1 sm:px-0">
            <UIcon name="i-ph-sparkle-bold" class="w-5 h-5 text-primary" />
            <h2 class="text-lg font-semibold text-highlighted">{{ t('page_current') }}</h2>
          </div>
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-3 lg:gap-4">
            <div v-if="activePending" class="col-span-full py-8 flex justify-center">
              <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin text-dimmed" />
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
              />
            </template>
          </div>
        </section>

        <!-- History Section -->
        <section v-if="sortedHistoryRecs?.length > 0 || historyPending">
          <div
            data-mouse-shortcut
            class="flex items-center justify-between gap-2 mb-4 pt-4 border-t border-default cursor-pointer select-none px-1 sm:px-0"
            @click="
              () => {
                isHistoryOpen = !isHistoryOpen
              }
            "
          >
            <div class="flex items-center gap-2">
              <UIcon name="i-ph-clock-bold" class="w-5 h-5 text-primary" />
              <h2 class="text-lg font-semibold text-highlighted">
                <button type="button" class="text-left" :aria-expanded="isHistoryOpen">
                  {{ t('page_history') }}
                </button>
              </h2>
              <UBadge
                v-if="sortedHistoryRecs?.length > 0"
                color="neutral"
                variant="subtle"
                size="sm"
              >
                {{ sortedHistoryRecs.length }}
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
            <div v-if="historyPending" class="col-span-full py-8 flex justify-center">
              <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin text-dimmed" />
            </div>
            <template v-else>
              <RecommendationCard
                v-for="rec in sortedHistoryRecs"
                :key="rec.id"
                :recommendation="rec"
                @toggle-pin="togglePin"
                @update-status="updateStatus"
              />
            </template>
          </div>
        </section>

        <!-- Clear Confirmation Modal -->
        <UModal
          v-model:open="showClearModal"
          :title="t('page_clear_modal_title')"
          :description="t('page_clear_modal_description')"
        >
          <template #content>
            <UCard :ui="{ root: 'divide-y divide-default' }">
              <template #header>
                <div class="flex items-center justify-between">
                  <h3 class="text-base font-semibold text-highlighted">
                    {{ t('page_clear_modal_heading') }}
                  </h3>
                  <UButton
                    :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
                    color="neutral"
                    variant="ghost"
                    icon="i-ph-x-bold"
                    class="-my-1"
                    @click="
                      () => {
                        showClearModal = false
                      }
                    "
                  />
                </div>
              </template>

              <div class="p-4">
                <p class="text-sm text-muted">
                  {{ t('page_clear_modal_body') }}
                </p>
              </div>

              <template #footer>
                <div class="flex justify-end gap-3">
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
                </div>
              </template>
            </UCard>
          </template>
        </UModal>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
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

  const { onTaskCompleted, onTaskFailed } = useUserRunsState()
  const { refresh: refreshUserRuns } = useUserRuns()

  // Global listener for ANY recommendation generation completing
  // This works even if the page was refreshed or opened in another tab
  onTaskCompleted('generate-recommendations', async (run) => {
    // An automatic run over its daily maximum: there is nothing new to show.
    if (run.output?.skipped) return

    // Add a small delay to ensure DB write consistency
    setTimeout(async () => {
      await refreshAll()
      toast.add({
        title: t.value('page_toast_new_title'),
        description: t.value('page_toast_new_description'),
        color: 'success',
        icon: 'i-ph-check-circle-bold'
      })
      refreshingAdvice.value = false
    }, 1000)
  })

  onTaskFailed('generate-recommendations', async (run) => {
    refreshingAdvice.value = false
    toast.add({
      title: t.value('page_toast_update_failed'),
      description: run.error?.message || t.value('page_toast_generate_failed'),
      color: 'error',
      icon: 'i-ph-warning-circle-bold'
    })
  })

  // Fetch Categories
  const { data: categories, refresh: refreshCategories } = await useFetch(
    '/api/recommendations/categories'
  )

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

  // Fetch Pinned (Always visible at top)
  // Only active pinned ones are shown here.
  const { data: pinnedRecs, refresh: refreshPinned } = await useFetch('/api/recommendations', {
    query: { isPinned: true, status: 'ACTIVE' },
    key: 'pinned-recs'
  })

  // Fetch Active (Unpinned)
  const {
    data: activeRecs,
    pending: activePending,
    refresh: refreshActive
  } = await useFetch('/api/recommendations', {
    query: { status: 'ACTIVE', isPinned: false, category: selectedCategory },
    key: 'active-recs',
    watch: [selectedCategory]
  })

  // Fetch History (Completed/Dismissed)
  const {
    data: allHistory,
    pending: historyPending,
    refresh: refreshHistory
  } = await useFetch('/api/recommendations', {
    query: { status: 'ALL', category: selectedCategory },
    lazy: true,
    key: 'history-recs',
    watch: [selectedCategory]
  })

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

  const sortRecommendations = (recs: any[] | null | undefined) => {
    if (!recs) return []
    return [...recs].sort((a, b) => {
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
      sortedHistoryRecs.value?.length
    )
  )

  const sortedHistoryRecs = computed(() => {
    const history = allHistory.value?.filter((r: any) => r.status !== 'ACTIVE') || []
    return sortRecommendations(history)
  })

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
        body: { status }
      })

      let action = t.value('page_toast_updated')
      if (status === 'COMPLETED') action = t.value('page_toast_done')
      else if (status === 'DISMISSED') action = t.value('page_toast_dismissed')
      else if (status === 'ACTIVE') action = t.value('page_toast_restored')

      toast.add({ title: action, color: 'success' })
      await refreshAll()
    } catch (e) {
      toast.add({ title: t.value('page_toast_status_error'), color: 'error' })
    }
  }
</script>
