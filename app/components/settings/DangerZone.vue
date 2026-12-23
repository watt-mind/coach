<template>
  <div class="space-y-6">
    <!-- Training Data Management -->
    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon name="i-heroicons-calendar" class="w-5 h-5 text-warning" />
          <h2 class="text-xl font-semibold">{{ t('danger_schedule_header') }}</h2>
        </div>
      </template>

      <div class="space-y-4">
        <div>
          <h3 class="font-medium mb-1">{{ t('danger_schedule_clear_title') }}</h3>
          <p class="text-sm text-muted mb-3">
            {{ t('danger_schedule_clear_desc') }}
          </p>
          <div class="flex flex-wrap gap-2">
            <UButton
              color="warning"
              variant="soft"
              :loading="clearingSchedule"
              @click="
                () => {
                  isClearScheduleModalOpen = true
                }
              "
            >
              {{ t('danger_button_clear_future') }}
            </UButton>
            <UButton
              color="warning"
              variant="soft"
              :loading="clearingPastSchedule"
              @click="
                () => {
                  isClearPastScheduleModalOpen = true
                }
              "
            >
              {{ t('danger_button_clear_past') }}
            </UButton>
            <UButton
              color="warning"
              variant="soft"
              :loading="clearingOrphanedSchedule"
              @click="
                () => {
                  isClearOrphanedScheduleModalOpen = true
                }
              "
            >
              {{ t('danger_button_clear_orphaned') }}
            </UButton>
          </div>
        </div>
      </div>
    </UCard>

    <!-- Athlete Profile Management -->
    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon name="i-heroicons-user-circle" class="w-5 h-5 text-warning" />
          <h2 class="text-xl font-semibold">{{ t('danger_athlete_header') }}</h2>
        </div>
      </template>

      <div class="space-y-4">
        <div>
          <h3 class="font-medium mb-1">{{ t('danger_athlete_wipe_title') }}</h3>
          <p class="text-sm text-muted mb-3">
            {{ t('danger_athlete_wipe_desc') }}
          </p>
          <UButton
            color="warning"
            variant="soft"
            :loading="wipingProfiles"
            @click="
              () => {
                isWipeProfilesModalOpen = true
              }
            "
          >
            {{ t('danger_button_wipe_profiles') }}
          </UButton>
        </div>
      </div>
    </UCard>

    <!-- AI Analysis Management -->
    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon name="i-heroicons-sparkles" class="w-5 h-5 text-warning" />
          <h2 class="text-xl font-semibold">{{ t('danger_ai_header') }}</h2>
        </div>
      </template>

      <div class="space-y-4">
        <div>
          <h3 class="font-medium mb-1">{{ t('danger_ai_wipe_title') }}</h3>
          <p class="text-sm text-muted mb-3">
            {{ t('danger_ai_wipe_desc') }}
          </p>
          <UButton
            color="warning"
            variant="soft"
            :loading="wipingAnalysis"
            @click="
              () => {
                isWipeAnalysisModalOpen = true
              }
            "
          >
            {{ t('danger_button_wipe_ai') }}
          </UButton>
        </div>
      </div>
    </UCard>

    <!-- Imported Data Management (New) -->
    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon name="i-heroicons-circle-stack" class="w-5 h-5 text-warning" />
          <h2 class="text-xl font-semibold">{{ t('danger_imported_header') }}</h2>
        </div>
      </template>

      <div class="space-y-6">
        <div>
          <h3 class="font-medium mb-1">Wipe Synced Activities</h3>
          <p class="text-sm text-muted mb-3">
            Remove all actual activity data imported from external sources (Strava, Garmin,
            Intervals.icu, etc.). This is useful for resolving integration conflicts or clearing
            duplicate activities.
          </p>
          <UButton
            color="warning"
            variant="soft"
            :loading="wipingSyncedActivities"
            @click="
              () => {
                isWipeSyncedActivitiesModalOpen = true
              }
            "
          >
            Wipe Synced Activities
          </UButton>
        </div>

        <USeparator />

        <div>
          <h3 class="font-medium mb-1">Wipe Wellness Data</h3>
          <p class="text-sm text-muted mb-3">
            Clear all imported health metrics including HRV, RHR, SpO2, and Sleep logs. This does
            not affect your workout data.
          </p>
          <UButton
            color="warning"
            variant="soft"
            :loading="wipingWellness"
            @click="
              () => {
                isWipeWellnessModalOpen = true
              }
            "
          >
            Wipe Wellness Data
          </UButton>
        </div>

        <USeparator />

        <div>
          <h3 class="font-medium mb-1">Wipe Nutrition Logs</h3>
          <p class="text-sm text-muted mb-3">
            Clear all imported calorie, macro, and hydration data. This will also remove any
            AI-generated nutrition plans or recommendations.
          </p>
          <UButton
            color="warning"
            variant="soft"
            :loading="wipingNutrition"
            @click="
              () => {
                isWipeNutritionModalOpen = true
              }
            "
          >
            Wipe Nutrition Logs
          </UButton>
        </div>
      </div>
    </UCard>

    <!-- Account Deletion -->
    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon name="i-heroicons-exclamation-triangle" class="w-5 h-5 text-error" />
          <h2 class="text-xl font-semibold text-error">Account Deletion</h2>
        </div>
      </template>

      <div class="space-y-4">
        <p class="text-sm text-muted">
          Once you delete your account, there is no going back. Please be certain.
        </p>
        <p v-if="accountDeletionBlocked" class="text-sm text-warning">
          {{ accountDeletionBlockReason }}
        </p>
        <UButton
          color="error"
          variant="outline"
          :loading="deletingAccount"
          :disabled="accountDeletionBlocked"
          @click="
            () => {
              void openDeleteAccountModal()
            }
          "
        >
          Delete Account
        </UButton>
      </div>
    </UCard>

    <!-- Data Portability -->
    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon name="i-heroicons-arrow-down-tray" class="w-5 h-5 text-primary" />
          <h2 class="text-xl font-semibold">Data Portability</h2>
        </div>
      </template>

      <div class="space-y-4">
        <div>
          <h3 class="font-medium mb-1">Export My Data</h3>
          <p class="text-sm text-muted mb-3">
            Download your entire data universe, including workouts, health metrics, and chat
            history, in a standardized JSON format.
          </p>
          <UButton
            color="primary"
            variant="soft"
            icon="i-heroicons-arrow-down-tray"
            :loading="exportingData"
            @click="
              () => {
                void executeExportData()
              }
            "
          >
            Export My Data (.json)
          </UButton>
        </div>
      </div>
    </UCard>

    <!-- Clear Schedule Confirmation Modal -->
    <UModal
      v-model:open="isClearScheduleModalOpen"
      title="Clear Future Schedule"
      description="Confirm the removal of upcoming training sessions."
    >
      <template #body>
        <p>
          Are you sure? This will delete ALL future planned workouts from your schedule AND remove
          them from Intervals.icu.
        </p>
      </template>

      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="ghost"
            @click="
              () => {
                isClearScheduleModalOpen = false
              }
            "
            >{{ t('banner_exit') }}</UButton
          >
          <UButton
            color="warning"
            :loading="clearingSchedule"
            @click="
              () => {
                void executeClearSchedule()
              }
            "
            >Clear Future Workouts</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Clear Past Schedule Confirmation Modal -->
    <UModal
      v-model:open="isClearPastScheduleModalOpen"
      title="Clear Past Schedule"
      description="Confirm the removal of non-completed past training sessions."
    >
      <template #body>
        <p>
          Are you sure? This will delete ALL past planned workouts that were NOT completed. This
          only affects workouts managed by CoachWatts.
        </p>
      </template>

      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="ghost"
            @click="
              () => {
                isClearPastScheduleModalOpen = false
              }
            "
            >{{ t('banner_exit') }}</UButton
          >
          <UButton
            color="warning"
            :loading="clearingPastSchedule"
            @click="
              () => {
                void executeClearPastSchedule()
              }
            "
            >Clear Past Workouts</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Clear Orphaned Schedule Confirmation Modal -->
    <UModal
      v-model:open="isClearOrphanedScheduleModalOpen"
      title="Clear Orphaned Workouts"
      description="Confirm the removal of training sessions from deleted or old plans."
    >
      <template #body>
        <p>
          Are you sure? This will delete ALL CoachWatts-managed workouts that belong to deleted or
          inactive training plans. Standalone recommendations for today and your current active plan
          will be preserved.
        </p>
      </template>

      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="ghost"
            @click="
              () => {
                isClearOrphanedScheduleModalOpen = false
              }
            "
            >{{ t('banner_exit') }}</UButton
          >
          <UButton
            color="warning"
            :loading="clearingOrphanedSchedule"
            @click="
              () => {
                void executeClearOrphanedSchedule()
              }
            "
            >Clear Orphaned Workouts</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Wipe Profiles Confirmation Modal -->
    <UModal
      v-model:open="isWipeProfilesModalOpen"
      title="Wipe Athlete Profiles"
      description="Confirm the irreversible deletion of AI athlete profiles and scores."
    >
      <template #body>
        <p>
          Are you sure? This will permanently delete all AI athlete profiles and reset your
          performance scores (Fitness, Recovery, etc.). You will need to regenerate them from the
          dashboard.
        </p>
      </template>
      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="ghost"
            @click="
              () => {
                isWipeProfilesModalOpen = false
              }
            "
            >{{ t('banner_exit') }}</UButton
          >
          <UButton
            color="warning"
            :loading="wipingProfiles"
            @click="
              () => {
                void executeWipeProfiles()
              }
            "
            >Wipe Profiles & Scores</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Wipe AI Analysis Confirmation Modal -->
    <UModal
      v-model:open="isWipeAnalysisModalOpen"
      title="Wipe AI Analysis Data"
      description="Confirm the removal of AI-generated insights and reports."
    >
      <template #body>
        <p>
          Are you sure? This will delete all AI-generated workout analyses, recommendations, and
          reports. You can regenerate them individually.
        </p>
      </template>
      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="ghost"
            @click="
              () => {
                isWipeAnalysisModalOpen = false
              }
            "
            >{{ t('banner_exit') }}</UButton
          >
          <UButton
            color="warning"
            :loading="wipingAnalysis"
            @click="
              () => {
                void executeWipeAnalysis()
              }
            "
            >Wipe AI Data</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Wipe Synced Activities Confirmation Modal -->
    <UModal
      v-model:open="isWipeSyncedActivitiesModalOpen"
      title="Wipe Synced Activities"
      description="Dangerous: This will delete ALL actual workout data and raw files."
    >
      <template #body>
        <div class="space-y-2">
          <p class="text-error font-semibold">Warning: This action is irreversible.</p>
          <p>
            All imported workouts, performance scores, and FIT files will be permanently removed
            from your account. You will need to re-sync your integrations to recover this data.
          </p>
        </div>
      </template>
      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="ghost"
            @click="
              () => {
                isWipeSyncedActivitiesModalOpen = false
              }
            "
            >{{ t('banner_exit') }}</UButton
          >
          <UButton
            color="warning"
            :loading="wipingSyncedActivities"
            @click="
              () => {
                void executeWipeSyncedActivities()
              }
            "
            >Wipe Synced Activities</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Wipe Wellness Confirmation Modal -->
    <UModal
      v-model:open="isWipeWellnessModalOpen"
      title="Wipe Wellness Data"
      description="Confirm the removal of imported health metrics."
    >
      <template #body>
        <div class="space-y-2">
          <p class="text-error font-semibold">Warning: This action is irreversible.</p>
          <p>
            All HRV, RHR, and Sleep logs will be permanently deleted. This is typically used to fix
            ingestion errors from specific sources.
          </p>
        </div>
      </template>
      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="ghost"
            @click="
              () => {
                isWipeWellnessModalOpen = false
              }
            "
            >{{ t('banner_exit') }}</UButton
          >
          <UButton
            color="warning"
            :loading="wipingWellness"
            @click="
              () => {
                void executeWipeWellness()
              }
            "
            >Wipe Wellness Data</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Wipe Nutrition Confirmation Modal -->
    <UModal
      v-model:open="isWipeNutritionModalOpen"
      title="Wipe Nutrition Logs"
      description="Confirm the removal of imported nutrition data."
    >
      <template #body>
        <div class="space-y-2">
          <p class="text-error font-semibold">Warning: This action is irreversible.</p>
          <p>
            All calorie, macro, and hydration data will be permanently deleted. Related AI plans and
            recommendations will also be cleared.
          </p>
        </div>
      </template>
      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="ghost"
            @click="
              () => {
                isWipeNutritionModalOpen = false
              }
            "
            >{{ t('banner_exit') }}</UButton
          >
          <UButton
            color="warning"
            :loading="wipingNutrition"
            @click="
              () => {
                void executeWipeNutrition()
              }
            "
            >Wipe Nutrition Logs</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Delete Account Confirmation Modal -->
    <UModal
      v-model:open="isDeleteAccountModalOpen"
      title="Delete Account"
      description="Dangerous: This will permanently delete your entire account and all data."
    >
      <template #body>
        <p v-if="accountDeletionBlocked" class="text-warning font-semibold mb-2">
          {{ accountDeletionBlockReason }}
        </p>
        <template v-else>
          <p class="text-error font-semibold mb-2">Warning: This action is irreversible.</p>
          <p>All your data including workouts, metrics, and reports will be permanently deleted.</p>
          <p class="mt-2">
            A subscription you bought on the web ends immediately, without a refund. We cannot
            cancel App Store or Google Play subscriptions: cancel those in the store, or you will
            keep being charged.
          </p>
        </template>
      </template>
      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="ghost"
            @click="
              () => {
                isDeleteAccountModalOpen = false
              }
            "
            >{{ t('banner_exit') }}</UButton
          >
          <UButton
            color="error"
            :loading="deletingAccount"
            :disabled="accountDeletionBlocked"
            @click="
              () => {
                void executeDeleteAccount()
              }
            "
          >
            Delete Account</UButton
          >
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { useAppLogout } from '#imports'
  import { profileSettingsCardUi } from '~/utils/mobile-surface-ui'

  const { t } = useTranslate('settings')
  const toast = useToast()
  const { logout } = useAppLogout()
  const coachingStore = useCoachingStore()
  const clearingSchedule = ref(false)
  const clearingPastSchedule = ref(false)
  const clearingOrphanedSchedule = ref(false)
  const wipingProfiles = ref(false)
  const wipingAnalysis = ref(false)
  const wipingSyncedActivities = ref(false)
  const wipingWellness = ref(false)
  const wipingNutrition = ref(false)
  const deletingAccount = ref(false)
  const exportingData = ref(false)
  const isClearScheduleModalOpen = ref(false)
  const isClearPastScheduleModalOpen = ref(false)
  const isClearOrphanedScheduleModalOpen = ref(false)
  const isWipeProfilesModalOpen = ref(false)
  const isWipeAnalysisModalOpen = ref(false)
  const isWipeSyncedActivitiesModalOpen = ref(false)
  const isWipeWellnessModalOpen = ref(false)
  const isWipeNutritionModalOpen = ref(false)
  const isDeleteAccountModalOpen = ref(false)

  const impersonationMeta = useCookie<{
    adminId: string
    adminEmail: string
    impersonatedUserId: string
    impersonatedUserEmail: string
  }>('auth.impersonation_meta')

  const accountDeletionBlockReason = computed(() => {
    if (impersonationMeta.value) {
      return 'Stop impersonating before using account deletion.'
    }

    if (coachingStore.isCoachingMode) {
      return 'Exit coaching mode before using account deletion.'
    }

    return null
  })

  const accountDeletionBlocked = computed(() => !!accountDeletionBlockReason.value)

  function openDeleteAccountModal() {
    if (accountDeletionBlocked.value) {
      toast.add({
        title: 'Account deletion unavailable',
        description:
          accountDeletionBlockReason.value || 'You cannot delete this account right now.',
        color: 'warning'
      })
      return
    }

    isDeleteAccountModalOpen.value = true
  }

  async function executeExportData() {
    exportingData.value = true
    try {
      const response = await fetch('/api/profile/export', { credentials: 'include' })
      if (!response.ok) {
        throw new Error(`Export failed (${response.status})`)
      }

      const blob = await response.blob()
      const disposition = response.headers.get('content-disposition')
      const filenameMatch = disposition?.match(/filename="([^"]+)"/)
      const filename = filenameMatch?.[1] || 'watts_export.json'
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      link.click()
      URL.revokeObjectURL(url)

      toast.add({
        title: 'Export Started',
        description: 'Your data universe is being bundled for download.',
        color: 'success'
      })
    } catch (error) {
      console.error('Failed to export data', error)
      toast.add({
        title: 'Action Failed',
        description: 'Could not export your data universe.',
        color: 'error'
      })
    } finally {
      setTimeout(() => {
        exportingData.value = false
      }, 1000)
    }
  }

  async function executeClearSchedule() {
    clearingSchedule.value = true
    try {
      const result: any = await $fetch<any, string & {}>('/api/plans/workouts/future', {
        method: 'DELETE'
      })

      toast.add({
        title: 'Schedule Cleared',
        description: `Removed ${result.count} future planned workouts.`,
        color: 'success'
      })
      isClearScheduleModalOpen.value = false
    } catch (error) {
      console.error('Failed to clear schedule', error)
      toast.add({
        title: 'Action Failed',
        description: 'Could not clear future workouts.',
        color: 'error'
      })
    } finally {
      clearingSchedule.value = false
    }
  }

  async function executeClearPastSchedule() {
    clearingPastSchedule.value = true
    try {
      const result: any = await $fetch<any, string & {}>('/api/plans/workouts/past', {
        method: 'DELETE'
      })

      toast.add({
        title: 'Schedule Cleared',
        description: `Removed ${result.count} past planned workouts.`,
        color: 'success'
      })
      isClearPastScheduleModalOpen.value = false
    } catch (error) {
      console.error('Failed to clear past schedule', error)
      toast.add({
        title: 'Action Failed',
        description: 'Could not clear past workouts.',
        color: 'error'
      })
    } finally {
      clearingPastSchedule.value = false
    }
  }

  async function executeClearOrphanedSchedule() {
    clearingOrphanedSchedule.value = true
    try {
      const result: any = await $fetch<any, string & {}>('/api/plans/workouts/orphaned', {
        method: 'DELETE'
      })

      toast.add({
        title: 'Orphaned Workouts Cleared',
        description: `Removed ${result.localCount} local and ${result.remoteCount} remote orphaned planned workouts.`,
        color: 'success'
      })
      isClearOrphanedScheduleModalOpen.value = false
    } catch (error) {
      console.error('Failed to clear orphaned workouts', error)
      toast.add({
        title: 'Action Failed',
        description: 'Could not clear orphaned workouts.',
        color: 'error'
      })
    } finally {
      clearingOrphanedSchedule.value = false
    }
  }

  async function executeWipeAnalysis() {
    wipingAnalysis.value = true
    try {
      const result: any = await $fetch<any, string & {}>('/api/profile/ai-analysis', {
        method: 'DELETE'
      })

      toast.add({
        title: 'AI Data Wiped',
        description: `Cleared ${result.counts.workouts} analyses and ${result.counts.recommendations} recommendations.`,
        color: 'success'
      })
      isWipeAnalysisModalOpen.value = false
    } catch (error) {
      console.error('Failed to wipe AI data', error)
      toast.add({
        title: 'Action Failed',
        description: 'Could not wipe AI analysis data.',
        color: 'error'
      })
    } finally {
      wipingAnalysis.value = false
    }
  }

  async function executeWipeProfiles() {
    wipingProfiles.value = true
    try {
      const result: any = await $fetch<any, string & {}>('/api/profile/athlete-profiles', {
        method: 'DELETE'
      })

      toast.add({
        title: 'Profiles Wiped',
        description: `Removed ${result.count} profile records and reset scores.`,
        color: 'success'
      })
      isWipeProfilesModalOpen.value = false
    } catch (error) {
      console.error('Failed to wipe profiles', error)
      toast.add({
        title: 'Action Failed',
        description: 'Could not wipe athlete profiles.',
        color: 'error'
      })
    } finally {
      wipingProfiles.value = false
    }
  }

  async function executeWipeSyncedActivities() {
    wipingSyncedActivities.value = true
    try {
      const result: any = await $fetch<any, string & {}>('/api/profile/synced-activities', {
        method: 'DELETE'
      })

      toast.add({
        title: 'Activities Wiped',
        description: `Permanently deleted ${result.counts.workouts} workouts and ${result.counts.fitFiles} raw files.`,
        color: 'success'
      })
      isWipeSyncedActivitiesModalOpen.value = false
    } catch (error) {
      console.error('Failed to wipe synced activities', error)
      toast.add({
        title: 'Action Failed',
        description: 'Could not wipe synced activities.',
        color: 'error'
      })
    } finally {
      wipingSyncedActivities.value = false
    }
  }

  async function executeWipeWellness() {
    wipingWellness.value = true
    try {
      const result: any = await $fetch<any, string & {}>('/api/profile/wellness', {
        method: 'DELETE'
      })

      toast.add({
        title: 'Wellness Data Wiped',
        description: `Cleared ${result.counts.wellness} logs.`,
        color: 'success'
      })
      isWipeWellnessModalOpen.value = false
    } catch (error) {
      console.error('Failed to wipe wellness data', error)
      toast.add({
        title: 'Action Failed',
        description: 'Could not wipe wellness data.',
        color: 'error'
      })
    } finally {
      wipingWellness.value = false
    }
  }

  async function executeWipeNutrition() {
    wipingNutrition.value = true
    try {
      const result: any = await $fetch<any, string & {}>('/api/profile/nutrition', {
        method: 'DELETE'
      })

      toast.add({
        title: 'Nutrition Logs Wiped',
        description: `Removed ${result.counts.nutrition} logs and ${result.counts.plans} plans.`,
        color: 'success'
      })
      isWipeNutritionModalOpen.value = false
    } catch (error) {
      console.error('Failed to wipe nutrition logs', error)
      toast.add({
        title: 'Action Failed',
        description: 'Could not wipe nutrition logs.',
        color: 'error'
      })
    } finally {
      wipingNutrition.value = false
    }
  }

  async function executeDeleteAccount() {
    if (accountDeletionBlocked.value) {
      toast.add({
        title: 'Account deletion unavailable',
        description:
          accountDeletionBlockReason.value || 'You cannot delete this account right now.',
        color: 'warning'
      })
      return
    }

    deletingAccount.value = true
    try {
      await $fetch<any, string & {}>('/api/profile', {
        method: 'DELETE'
      })

      toast.add({
        title: 'Account Deleted',
        description: 'Your account has been scheduled for deletion. Signing out...',
        color: 'success'
      })

      // Give a moment for the toast to be seen? No, just sign out.
      await logout('/login')
    } catch (error) {
      console.error('Failed to delete account', error)
      toast.add({
        title: 'Action Failed',
        description: 'Could not delete account. Please try again.',
        color: 'error'
      })
      deletingAccount.value = false
    }
  }
</script>
