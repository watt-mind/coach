<template>
  <UDashboardPanel id="training-plan-page">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }" :title="t('page_title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <DashboardTriggerMonitorButton />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-4 sm:space-y-6">
        <div v-if="!activePlan">
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
            {{ t('page_title') }}
          </h1>
        </div>

        <div
          v-if="status === 'error'"
          class="rounded-xl border border-default bg-default p-6 text-sm text-muted"
        >
          <p role="alert">{{ t('page_load_failed') }}</p>
          <UButton
            color="neutral"
            variant="outline"
            class="mt-3"
            icon="i-ph-arrows-clockwise-bold"
            @click="
              () => {
                void fetchActivePlan()
              }
            "
          >
            {{ $t({ key: 'retry', ns: 'common' }) }}
          </UButton>
        </div>

        <!-- Loading State -->
        <div v-if="loading && !activePlan" class="space-y-6">
          <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <UCard v-for="i in 3" :key="i">
              <template #header>
                <USkeleton class="h-4 w-32" />
              </template>
              <div class="flex flex-col items-center justify-center h-32 space-y-3">
                <USkeleton class="h-12 w-12 rounded-full" />
                <USkeleton class="h-4 w-24" />
              </div>
            </UCard>
          </div>
          <UCard>
            <template #header>
              <USkeleton class="h-4 w-48" />
            </template>
            <div class="space-y-4">
              <USkeleton v-for="i in 5" :key="i" class="h-12 w-full" />
            </div>
          </UCard>
        </div>

        <!-- Active Plan View -->
        <div v-else-if="activePlan" class="space-y-4 sm:space-y-6">
          <UAlert
            v-if="blocksToRetry.length > 0"
            color="warning"
            variant="subtle"
            icon="i-ph-warning-circle-bold"
            :title="t('page_blocks_missing_title')"
            :description="
              t('page_blocks_missing_description', {
                blocks: blocksToRetry
                  .map((block: any) => block.name.split('[')[0].trim())
                  .join(', ')
              })
            "
          >
            <template #actions>
              <UButton
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-ph-arrows-clockwise-bold"
                :loading="isRetrying"
                @click="
                  () => {
                    void retryBlocks()
                  }
                "
              >
                {{ $t({ key: 'retry', ns: 'common' }) }}
              </UButton>
            </template>
          </UAlert>
          <PlanDashboard
            :key="activePlan.id"
            :plan="activePlan"
            :user-ftp="userFtp"
            :is-generating="isPolling"
            :should-auto-generate="autoTriggerStructure"
            :page-actions="pageActions"
            @refresh="fetchActivePlan"
            @generation-started="autoTriggerStructure = false"
          />
        </div>

        <!-- No Plan State / Onboarding -->
        <UiEmptyState
          v-else-if="status !== 'error'"
          icon="i-ph-trophy-bold"
          :title="t('page_empty_title')"
          :description="t('page_empty_description')"
        >
          <UButton @click.stop="openWizard">{{ t('page_create_training_plan') }}</UButton>
        </UiEmptyState>

        <!-- Plan Wizard Modal -->
        <!-- Only render if explicitly open to prevent ghost clicks -->
        <UModal
          v-if="showWizard"
          v-model:open="showWizard"
          :ui="{ content: 'w-full sm:max-w-4xl' }"
          :title="t('page_create_training_plan')"
          :description="t(activePlan ? 'page_wizard_keeps_plan' : 'page_wizard_description')"
        >
          <template #body>
            <div>
              <PlanWizard @close="showWizard = false" @plan-created="onPlanCreated" />
            </div>
          </template>
        </UModal>

        <!-- Share Plan Modal -->
        <UModal
          v-model:open="isShareModalOpen"
          :title="t('page_share_title')"
          :description="t('page_share_description')"
        >
          <template #body>
            <ShareAccessPanel
              :link="shareLink"
              :loading="generatingShareLink"
              :expiry-value="shareExpiryValue"
              :resource-label="t('page_share_resource')"
              :share-title="
                activePlan?.goal?.title
                  ? t('page_share_text_goal', { title: activePlan.goal.title })
                  : t('page_share_text_default')
              "
              @update:expiry-value="shareExpiryValue = $event"
              @generate="generateShareLink"
              @stop="stopSharing"
              @copy="copyToClipboard"
            />
          </template>
        </UModal>

        <!-- New Plan Confirmation Modal -->
        <UModal
          v-model:open="isArchiveModalOpen"
          :title="t('page_create_new_plan')"
          :description="t('page_archive_description')"
        >
          <template #footer>
            <div class="flex justify-end gap-2 w-full">
              <UButton
                color="neutral"
                variant="outline"
                @click="
                  () => {
                    isArchiveModalOpen = false
                  }
                "
              >
                {{ t('page_cancel') }}
              </UButton>
              <UButton
                color="primary"
                @click="
                  () => {
                    isArchiveModalOpen = false
                    openWizard()
                  }
                "
              >
                {{ t('page_create_plan') }}
              </UButton>
            </div>
          </template>
        </UModal>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { useLocalStorage } from '@vueuse/core'
  import PlanWizard from '~/components/plans/PlanWizard.vue'
  import { firstOpenWeek } from '~/utils/first-open-week'
  import { trackStartedRun } from '~/composables/useUserRuns'
  import { ACTIVE_STATUSES, type TriggerRun } from '~/utils/user-runs-client'
  import PlanDashboard from '~/components/plans/PlanDashboard.vue'

  const { t } = useTranslate('plans')

  definePageMeta({
    middleware: 'auth'
  })

  useHead(computed(() => ({ title: t.value('page_title') })))

  const showWizard = ref(false)
  const isPolling = ref(false)
  const { localDay } = useAthleteDay()
  const autoTriggerStructure = ref(false)
  const isArchiveModalOpen = ref(false)
  const toast = useToast()

  // Share state
  const isShareModalOpen = ref(false)
  const shareExpiryValue = ref('2592000')

  const fetchPage = usePageFetch()
  const { data, status, refresh } = await usePageData<any>('active-plan', () =>
    fetchPage('/api/plans/active')
  )
  // A failed reload empties `data`; what was loaded before stays on screen.
  const loaded = ref<any>(data.value)
  watch(
    data,
    (value) => {
      if (value) loaded.value = value
    },
    { flush: 'sync' }
  )
  const activePlan = computed(() => loaded.value?.plan)

  const { shareLink, generatingShareLink, generateShareLink, stopSharing } = useResourceShare(
    'TRAINING_PLAN',
    computed(() => activePlan.value?.id)
  )
  const userFtp = computed(() => loaded.value?.userFtp)
  const loading = computed(() => status.value === 'pending')

  const copyToClipboard = () => {
    if (!shareLink.value) return

    navigator.clipboard.writeText(shareLink.value)
    toast.add({
      title: t.value('page_copied'),
      description: t.value('page_link_copied'),
      color: 'success'
    })
  }

  // Watch for share modal opening to generate link if it doesn't exist
  watch(isShareModalOpen, (newValue) => {
    if (newValue && !shareLink.value) {
      generateShareLink()
    }
  })

  // Watch for plan changes to reset share link
  watch(
    () => activePlan.value?.id,
    () => {
      shareLink.value = ''
    }
  )

  const pageActions = computed(() => [
    {
      label: t.value('page_share'),
      icon: 'i-ph-share-network-bold',
      onSelect: () => (isShareModalOpen.value = true)
    },
    {
      label: t.value('page_my_plans'),
      icon: 'i-ph-bookmark-simple-bold',
      onSelect: () => void navigateTo('/library/plans')
    },
    { label: t.value('page_new_plan'), icon: 'i-ph-plus-bold', onSelect: startNewPlan }
  ])

  function fetchActivePlan() {
    refresh()
  }

  function openWizard() {
    showWizard.value = true
  }

  function startNewPlan() {
    isArchiveModalOpen.value = true
  }

  const BLOCK_TASK = 'generate-training-block'
  const { serverError } = useServerMessage()
  const { runs, isLoading: isLoadingRuns, refresh: refreshRuns } = useUserRuns()
  /** What ran when the page was opened, so that the notice about phases does not come in later. */
  const { data: runsAtOpening } = await usePageData<TriggerRun[]>('plan-runs', () =>
    fetchPage('/api/runs/active')
  )
  const hasLoadedRuns = ref(false)
  const isRetrying = ref(false)
  /** The block of each job this page knows of: a run just started has no tags yet. */
  const jobBlocks = ref<Record<string, string>>({})
  // Kept over a reload: a block that failed to queue is retried with the same choice.
  const chosenWorkouts = useLocalStorage('plan-chosen-workouts', {
    planId: '',
    ids: [] as string[],
    leftOutIds: [] as string[]
  })

  onMounted(loadRuns)

  async function loadRuns() {
    // Returns at once while another load is under way.
    await refreshRuns()
    hasLoadedRuns.value = !isLoadingRuns.value
  }
  watch(isLoadingRuns, (isLoading) => {
    if (!isLoading) hasLoadedRuns.value = true
  })

  function followBlockJob(blockId: string, jobId: string) {
    jobBlocks.value = { ...jobBlocks.value, [jobId]: blockId }
    trackStartedRun(jobId, BLOCK_TASK)
  }

  /**
   * Blocks of a goal's plan with days to come that were never generated: a generation leaves an
   * explanation on every week.
   */
  const ungeneratedBlocks = computed(() => {
    if (!activePlan.value?.goalId) return []
    const today = localDay.value
    return (activePlan.value.blocks ?? []).filter((block: any) => {
      const weeks = block.weeks ?? []
      return (
        firstOpenWeek(weeks, today) &&
        !weeks.some((week: any) => week.explanation || week.workouts?.length > 0)
      )
    })
  })

  const blocksToRetry = computed(() => {
    const knownRuns = hasLoadedRuns.value ? runs.value : runsAtOpening.value
    if (!knownRuns) return []
    // The workouts of a completed run arrive with the next load of the plan.
    const coveredIds = new Set(
      knownRuns
        .filter(
          (run) =>
            run.taskIdentifier === BLOCK_TASK &&
            (ACTIVE_STATUSES.includes(run.status) || run.status === 'COMPLETED')
        )
        .flatMap((run) => [
          jobBlocks.value[run.id],
          ...(run.tags ?? []).map((tag) => tag.replace(/^training-block:/, ''))
        ])
    )
    return ungeneratedBlocks.value.filter((block: any) => !coveredIds.has(block.id))
  })

  async function retryBlocks() {
    if (isRetrying.value) return
    isRetrying.value = true
    const { planId, ids, leftOutIds } = chosenWorkouts.value
    const isChosen = planId === activePlan.value?.id
    const anchorWorkoutIds = isChosen ? ids : []
    // A choice stored by an earlier version has no such list.
    const leftOutWorkoutIds = (isChosen && leftOutIds) || []
    let failure: unknown
    try {
      for (const { id: blockId } of [...blocksToRetry.value]) {
        try {
          const { jobId } = await $fetch<any, string & {}>('/api/plans/generate-block', {
            method: 'POST',
            body: {
              blockId,
              anchorWorkoutIds,
              ...(leftOutWorkoutIds.length > 0 && { leftOutWorkoutIds })
            }
          })
          followBlockJob(blockId, jobId)
        } catch (error) {
          console.error('Failed to retry the generation of a block:', error)
          failure = error
        }
      }
    } finally {
      isRetrying.value = false
    }
    toast.add(
      failure
        ? {
            title: t.value('dashboard_generation_failed'),
            description: serverError(failure) || t.value('dashboard_trigger_generation_failed'),
            color: 'error'
          }
        : {
            title: t.value('dashboard_generation_started'),
            description: t.value('page_generating_workouts'),
            color: 'info'
          }
    )
  }

  function onPlanCreated(
    plan: any,
    started: {
      blockJobs?: Array<{ blockId: string; jobId: string }>
      anchorWorkoutIds?: string[]
      leftOutWorkoutIds?: string[]
    } = {}
  ) {
    chosenWorkouts.value = {
      planId: plan.id,
      ids: started.anchorWorkoutIds ?? [],
      leftOutIds: started.leftOutWorkoutIds ?? []
    }
    for (const { blockId, jobId } of started.blockJobs ?? []) followBlockJob(blockId, jobId)
    hasLoadedRuns.value = false
    void loadRuns()

    // Optimistic update
    loaded.value = { ...loaded.value, plan }

    showWizard.value = false

    toast.add({
      title: t.value('page_plan_created'),
      description: t.value('page_generating_workouts'),
      color: 'info'
    })

    // Start polling for workouts
    startPolling()
  }

  let pollingInterval: ReturnType<typeof setInterval> | undefined
  onBeforeUnmount(() => clearInterval(pollingInterval))

  function startPolling() {
    if (isPolling.value) return
    isPolling.value = true

    let attempts = 0
    const maxAttempts = 20 // 1 minute

    pollingInterval = setInterval(async () => {
      attempts++
      await refresh()

      // A plan started in the past stays empty up to the week of today.
      const weeks = (activePlan.value?.blocks ?? []).flatMap((block: any) => block.weeks ?? [])
      const openWeek = firstOpenWeek(weeks, localDay.value)
      const hasWorkouts = openWeek?.workouts?.length > 0
      const needsRetry =
        blocksToRetry.value.length > 0 &&
        blocksToRetry.value.length === ungeneratedBlocks.value.length
      if ((weeks.length > 0 && !openWeek) || (needsRetry && !hasWorkouts)) {
        clearInterval(pollingInterval)
        isPolling.value = false
        return
      }

      if (hasWorkouts || attempts >= maxAttempts) {
        clearInterval(pollingInterval)
        isPolling.value = false
        if (hasWorkouts) {
          const isComplete = ungeneratedBlocks.value.length === 0
          toast.add({
            title: t.value('page_workouts_ready'),
            description: t.value(isComplete ? 'page_plan_populated' : 'page_first_workouts_ready'),
            color: isComplete ? 'success' : 'info'
          })

          // Pass a signal to PlanDashboard to auto-generate structure
          autoTriggerStructure.value = true
        } else {
          toast.add({
            title: t.value('page_still_generating'),
            description: t.value('page_still_generating_description'),
            color: 'warning'
          })
        }
      }
    }, 3000)
  }
</script>
