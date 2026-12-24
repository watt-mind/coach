<template>
  <UDashboardPanel id="training-plan-page">
    <template #header>
      <UDashboardNavbar :title="t('page_title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <div class="flex items-center gap-2">
            <ClientOnly>
              <DashboardTriggerMonitorButton />
            </ClientOnly>
            <UButton
              v-if="activePlan"
              :aria-label="t('page_share')"
              color="neutral"
              variant="outline"
              size="sm"
              class="font-bold"
              icon="i-heroicons-share"
              @click="
                () => {
                  isShareModalOpen = true
                }
              "
            >
              <span class="hidden sm:inline">{{ t('page_share') }}</span>
            </UButton>
            <UButton
              v-if="activePlan"
              :aria-label="t('page_my_plans')"
              color="neutral"
              variant="outline"
              size="sm"
              class="font-bold"
              icon="i-heroicons-bookmark"
              @click="
                () => {
                  void navigateTo('/plans')
                }
              "
            >
              <span class="hidden sm:inline">{{ t('page_my_plans') }}</span>
            </UButton>
            <UButton
              v-if="activePlan"
              color="neutral"
              variant="outline"
              size="sm"
              class="font-bold"
              icon="i-heroicons-plus"
              @click="
                () => {
                  void startNewPlan()
                }
              "
            >
              <span class="hidden sm:inline">{{ t('page_new_plan') }}</span>
              <span class="sm:hidden">{{ t('page_new') }}</span>
            </UButton>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="p-0 sm:p-6 space-y-4 sm:space-y-6 quick-capture-inset">
        <!-- Dashboard Branding -->
        <div class="px-4 sm:px-0">
          <h1 class="text-4xl font-black text-gray-900 dark:text-white uppercase tracking-tight">
            {{ t('page_title') }}
          </h1>
          <p
            class="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-[0.2em] mt-1 italic"
          >
            {{ t('page_subtitle') }}
          </p>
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
        <div v-else-if="activePlan">
          <PlanDashboard
            :key="activePlan.id"
            :plan="activePlan"
            :user-ftp="userFtp"
            :is-generating="isPolling"
            :should-auto-generate="autoTriggerStructure"
            @refresh="fetchActivePlan"
            @generation-started="autoTriggerStructure = false"
          />
        </div>

        <!-- No Plan State / Onboarding -->
        <div v-else class="max-w-4xl mx-auto text-center py-8 sm:py-12">
          <div
            class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-6 sm:p-10"
          >
            <div
              class="w-16 h-16 sm:w-20 sm:h-20 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-6"
            >
              <UIcon name="i-heroicons-trophy" class="w-8 h-8 sm:w-10 sm:h-10 text-primary" />
            </div>
            <h2 class="text-2xl sm:text-3xl font-bold mb-3">{{ t('page_empty_title') }}</h2>
            <p class="text-base sm:text-lg text-muted mb-8 max-w-lg mx-auto">
              {{ t('page_empty_description') }}
            </p>
            <UButton size="xl" color="primary" @click.stop="openWizard">
              {{ t('page_create_training_plan') }}
            </UButton>
          </div>
        </div>

        <!-- Plan Wizard Modal -->
        <!-- Only render if explicitly open to prevent ghost clicks -->
        <UModal
          v-if="showWizard"
          v-model:open="showWizard"
          :ui="{ content: 'w-full sm:max-w-4xl' }"
          :title="t('page_create_training_plan')"
          :description="t('page_wizard_description')"
        >
          <template #body>
            <div class="p-6">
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
              @copy="copyToClipboard"
            />
          </template>
          <template #footer>
            <UButton
              :label="t('page_close')"
              color="neutral"
              variant="ghost"
              @click="
                () => {
                  isShareModalOpen = false
                }
              "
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
                variant="ghost"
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
                  async () => {
                    isArchiveModalOpen = false
                    await abandonActivePlan()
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
  import PlanWizard from '~/components/plans/PlanWizard.vue'
  import PlanDashboard from '~/components/plans/PlanDashboard.vue'

  const { t } = useTranslate('plans')

  definePageMeta({
    middleware: 'auth'
  })

  useHead(computed(() => ({ title: t.value('page_title') })))

  const showWizard = ref(false)
  const isPolling = ref(false)
  const autoTriggerStructure = ref(false)
  const isArchiveModalOpen = ref(false)
  const toast = useToast()

  // Share state
  const isShareModalOpen = ref(false)
  const shareExpiryValue = ref('2592000')

  const { data, status, refresh } = (await (useFetch as any)('/api/plans/active')) as any
  const activePlan = computed(() => data.value?.plan)

  const { shareLink, generatingShareLink, generateShareLink } = useResourceShare(
    'TRAINING_PLAN',
    computed(() => activePlan.value?.id)
  )
  const userFtp = computed(() => data.value?.userFtp)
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

  function fetchActivePlan() {
    refresh()
  }

  function openWizard() {
    showWizard.value = true
  }

  async function abandonActivePlan() {
    if (!activePlan.value?.id) return

    try {
      await $fetch<any, string & {}>(`/api/plans/${activePlan.value.id}/abandon`, {
        method: 'POST'
      })
      // Clear local state
      data.value.plan = null
    } catch (error) {
      console.error('Failed to abandon plan:', error)
      toast.add({
        title: t.value('page_error'),
        description: t.value('page_archive_failed'),
        color: 'error'
      })
    }
  }

  function startNewPlan() {
    isArchiveModalOpen.value = true
  }

  function onPlanCreated(plan: any) {
    // Optimistic update
    if (!data.value) data.value = {}
    data.value.plan = plan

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

      // Check if first block has workouts
      const hasWorkouts = activePlan.value?.blocks?.[0]?.weeks?.[0]?.workouts?.length > 0

      if (hasWorkouts || attempts >= maxAttempts) {
        clearInterval(pollingInterval)
        isPolling.value = false
        if (hasWorkouts) {
          toast.add({
            title: t.value('page_workouts_ready'),
            description: t.value('page_plan_populated'),
            color: 'success'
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

  // Safety: Close wizard if plan exists
</script>
