<template>
  <div class="space-y-6">
    <!-- Training Data Management -->
    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon name="i-ph-calendar-blank-bold" class="w-5 h-5 text-warning" />
          <h2 class="text-lg font-semibold text-highlighted">{{ t('danger_schedule_header') }}</h2>
        </div>
      </template>

      <div class="space-y-4">
        <div>
          <h3 class="text-base font-semibold text-highlighted mb-1">
            {{ t('danger_schedule_clear_title') }}
          </h3>
          <p class="text-sm text-muted mb-3">
            {{ t('danger_schedule_clear_desc') }}
          </p>
          <div class="flex flex-wrap gap-2">
            <UButton
              color="error"
              variant="outline"
              :loading="clearingSchedule"
              :disabled="coachingStore.isCoachingMode"
              @click="
                () => {
                  isClearScheduleModalOpen = true
                }
              "
            >
              {{ t('danger_button_clear_future') }}
            </UButton>
            <UButton
              color="error"
              variant="outline"
              :loading="clearingPastSchedule"
              :disabled="coachingStore.isCoachingMode"
              @click="
                () => {
                  isClearPastScheduleModalOpen = true
                }
              "
            >
              {{ t('danger_button_clear_past') }}
            </UButton>
            <UButton
              color="error"
              variant="outline"
              :loading="clearingOrphanedSchedule"
              :disabled="coachingStore.isCoachingMode"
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
          <UIcon name="i-ph-user-circle-bold" class="w-5 h-5 text-warning" />
          <h2 class="text-lg font-semibold text-highlighted">{{ t('danger_athlete_header') }}</h2>
        </div>
      </template>

      <div class="space-y-4">
        <div>
          <h3 class="text-base font-semibold text-highlighted mb-1">
            {{ t('danger_athlete_wipe_title') }}
          </h3>
          <p class="text-sm text-muted mb-3">
            {{ t('danger_athlete_wipe_desc') }}
          </p>
          <UButton
            color="error"
            variant="outline"
            :loading="wipingProfiles"
            :disabled="coachingStore.isCoachingMode"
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
          <UIcon name="i-ph-sparkle-bold" class="w-5 h-5 text-warning" />
          <h2 class="text-lg font-semibold text-highlighted">{{ t('danger_ai_header') }}</h2>
        </div>
      </template>

      <div class="space-y-4">
        <div>
          <h3 class="text-base font-semibold text-highlighted mb-1">
            {{ t('danger_ai_wipe_title') }}
          </h3>
          <p class="text-sm text-muted mb-3">
            {{ t('danger_ai_wipe_desc') }}
          </p>
          <UButton
            color="error"
            variant="outline"
            :loading="wipingAnalysis"
            :disabled="coachingStore.isCoachingMode"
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
          <UIcon name="i-ph-database-bold" class="w-5 h-5 text-warning" />
          <h2 class="text-lg font-semibold text-highlighted">{{ t('danger_imported_header') }}</h2>
        </div>
      </template>

      <div class="space-y-6">
        <div>
          <h3 class="text-base font-semibold text-highlighted mb-1">
            {{ t('danger_activities_wipe_title') }}
          </h3>
          <p class="text-sm text-muted mb-3">
            {{ t('danger_activities_wipe_desc') }}
          </p>
          <UButton
            color="error"
            variant="outline"
            :loading="wipingSyncedActivities"
            :disabled="coachingStore.isCoachingMode"
            @click="
              () => {
                isWipeSyncedActivitiesModalOpen = true
              }
            "
          >
            {{ t('danger_button_wipe_activities') }}
          </UButton>
        </div>

        <USeparator />

        <div>
          <h3 class="text-base font-semibold text-highlighted mb-1">
            {{ t('danger_wellness_wipe_title') }}
          </h3>
          <p class="text-sm text-muted mb-3">
            {{ t('danger_wellness_wipe_desc') }}
          </p>
          <UButton
            color="error"
            variant="outline"
            :loading="wipingWellness"
            :disabled="coachingStore.isCoachingMode"
            @click="
              () => {
                isWipeWellnessModalOpen = true
              }
            "
          >
            {{ t('danger_button_wipe_wellness') }}
          </UButton>
        </div>

        <USeparator />

        <div>
          <h3 class="text-base font-semibold text-highlighted mb-1">
            {{ t('danger_nutrition_wipe_title') }}
          </h3>
          <p class="text-sm text-muted mb-3">
            {{ t('danger_nutrition_wipe_desc') }}
          </p>
          <UButton
            color="error"
            variant="outline"
            :loading="wipingNutrition"
            :disabled="coachingStore.isCoachingMode"
            @click="
              () => {
                isWipeNutritionModalOpen = true
              }
            "
          >
            {{ t('danger_button_wipe_nutrition') }}
          </UButton>
        </div>
      </div>
    </UCard>

    <!-- Account Deletion -->
    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon name="i-ph-warning-bold" class="w-5 h-5 text-error" />
          <h2 class="text-lg font-semibold text-error">{{ t('danger_account_header') }}</h2>
        </div>
      </template>

      <div class="space-y-4">
        <p class="text-sm text-muted">
          {{ t('danger_account_desc') }}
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
          {{ t('danger_button_delete_account') }}
        </UButton>
      </div>
    </UCard>

    <!-- Data Portability -->
    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon name="i-ph-download-simple-bold" class="w-5 h-5 text-primary" />
          <h2 class="text-lg font-semibold text-highlighted">{{ t('danger_export_header') }}</h2>
        </div>
      </template>

      <div class="space-y-4">
        <div>
          <h3 class="text-base font-semibold text-highlighted mb-1">
            {{ t('danger_export_title') }}
          </h3>
          <p class="text-sm text-muted mb-3">
            {{ t('danger_export_desc') }}
          </p>
          <UButton
            color="neutral"
            variant="outline"
            icon="i-ph-download-simple-bold"
            :loading="exportingData"
            :disabled="coachingStore.isCoachingMode"
            @click="
              () => {
                void executeExportData()
              }
            "
          >
            {{ t('danger_button_export') }}
          </UButton>
        </div>
      </div>
    </UCard>

    <!-- Clear Schedule Confirmation Modal -->
    <UModal
      v-model:open="isClearScheduleModalOpen"
      :title="t('danger_modal_clear_future_title')"
      :description="t('danger_modal_clear_future_desc')"
    >
      <template #body>
        <p>
          {{ t('danger_modal_clear_future_body') }}
        </p>
      </template>

      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                isClearScheduleModalOpen = false
              }
            "
            >{{ $t({ key: 'common_cancel', ns: 'common' }) }}</UButton
          >
          <UButton
            color="warning"
            :loading="clearingSchedule"
            @click="
              () => {
                void executeClearSchedule()
              }
            "
            >{{ t('danger_button_clear_future') }}</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Clear Past Schedule Confirmation Modal -->
    <UModal
      v-model:open="isClearPastScheduleModalOpen"
      :title="t('danger_modal_clear_past_title')"
      :description="t('danger_modal_clear_past_desc')"
    >
      <template #body>
        <p>
          {{ t('danger_modal_clear_past_body') }}
        </p>
      </template>

      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                isClearPastScheduleModalOpen = false
              }
            "
            >{{ $t({ key: 'common_cancel', ns: 'common' }) }}</UButton
          >
          <UButton
            color="warning"
            :loading="clearingPastSchedule"
            @click="
              () => {
                void executeClearPastSchedule()
              }
            "
            >{{ t('danger_button_confirm_clear_past') }}</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Clear Orphaned Schedule Confirmation Modal -->
    <UModal
      v-model:open="isClearOrphanedScheduleModalOpen"
      :title="t('danger_modal_clear_orphaned_title')"
      :description="t('danger_modal_clear_orphaned_desc')"
    >
      <template #body>
        <p>
          {{ t('danger_modal_clear_orphaned_body') }}
        </p>
      </template>

      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                isClearOrphanedScheduleModalOpen = false
              }
            "
            >{{ $t({ key: 'common_cancel', ns: 'common' }) }}</UButton
          >
          <UButton
            color="warning"
            :loading="clearingOrphanedSchedule"
            @click="
              () => {
                void executeClearOrphanedSchedule()
              }
            "
            >{{ t('danger_button_confirm_clear_orphaned') }}</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Wipe Profiles Confirmation Modal -->
    <UModal
      v-model:open="isWipeProfilesModalOpen"
      :title="t('danger_modal_wipe_profiles_title')"
      :description="t('danger_modal_wipe_profiles_desc')"
    >
      <template #body>
        <p>
          {{ t('danger_modal_wipe_profiles_body') }}
        </p>
      </template>
      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                isWipeProfilesModalOpen = false
              }
            "
            >{{ $t({ key: 'common_cancel', ns: 'common' }) }}</UButton
          >
          <UButton
            color="warning"
            :loading="wipingProfiles"
            @click="
              () => {
                void executeWipeProfiles()
              }
            "
            >{{ t('danger_button_wipe_profiles') }}</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Wipe AI Analysis Confirmation Modal -->
    <UModal
      v-model:open="isWipeAnalysisModalOpen"
      :title="t('danger_modal_wipe_ai_title')"
      :description="t('danger_modal_wipe_ai_desc')"
    >
      <template #body>
        <p>
          {{ t('danger_modal_wipe_ai_body') }}
        </p>
      </template>
      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                isWipeAnalysisModalOpen = false
              }
            "
            >{{ $t({ key: 'common_cancel', ns: 'common' }) }}</UButton
          >
          <UButton
            color="warning"
            :loading="wipingAnalysis"
            @click="
              () => {
                void executeWipeAnalysis()
              }
            "
            >{{ t('danger_button_wipe_ai') }}</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Wipe Synced Activities Confirmation Modal -->
    <UModal
      v-model:open="isWipeSyncedActivitiesModalOpen"
      :title="t('danger_modal_wipe_activities_title')"
      :description="t('danger_modal_wipe_activities_desc')"
    >
      <template #body>
        <div class="space-y-2">
          <p class="text-error font-semibold">{{ t('danger_modal_warning_irreversible') }}</p>
          <p>
            {{ t('danger_modal_wipe_activities_body') }}
          </p>
        </div>
      </template>
      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                isWipeSyncedActivitiesModalOpen = false
              }
            "
            >{{ $t({ key: 'common_cancel', ns: 'common' }) }}</UButton
          >
          <UButton
            color="warning"
            :loading="wipingSyncedActivities"
            @click="
              () => {
                void executeWipeSyncedActivities()
              }
            "
            >{{ t('danger_button_wipe_activities') }}</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Wipe Wellness Confirmation Modal -->
    <UModal
      v-model:open="isWipeWellnessModalOpen"
      :title="t('danger_modal_wipe_wellness_title')"
      :description="t('danger_modal_wipe_wellness_desc')"
    >
      <template #body>
        <div class="space-y-2">
          <p class="text-error font-semibold">{{ t('danger_modal_warning_irreversible') }}</p>
          <p>
            {{ t('danger_modal_wipe_wellness_body') }}
          </p>
        </div>
      </template>
      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                isWipeWellnessModalOpen = false
              }
            "
            >{{ $t({ key: 'common_cancel', ns: 'common' }) }}</UButton
          >
          <UButton
            color="warning"
            :loading="wipingWellness"
            @click="
              () => {
                void executeWipeWellness()
              }
            "
            >{{ t('danger_button_wipe_wellness') }}</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Wipe Nutrition Confirmation Modal -->
    <UModal
      v-model:open="isWipeNutritionModalOpen"
      :title="t('danger_modal_wipe_nutrition_title')"
      :description="t('danger_modal_wipe_nutrition_desc')"
    >
      <template #body>
        <div class="space-y-2">
          <p class="text-error font-semibold">{{ t('danger_modal_warning_irreversible') }}</p>
          <p>
            {{ t('danger_modal_wipe_nutrition_body') }}
          </p>
        </div>
      </template>
      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                isWipeNutritionModalOpen = false
              }
            "
            >{{ $t({ key: 'common_cancel', ns: 'common' }) }}</UButton
          >
          <UButton
            color="warning"
            :loading="wipingNutrition"
            @click="
              () => {
                void executeWipeNutrition()
              }
            "
            >{{ t('danger_button_wipe_nutrition') }}</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Delete Account Confirmation Modal -->
    <UModal
      v-model:open="isDeleteAccountModalOpen"
      :title="t('danger_modal_delete_account_title')"
      :description="t('danger_modal_delete_account_desc')"
    >
      <template #body>
        <p v-if="accountDeletionBlocked" class="text-warning font-semibold mb-2">
          {{ accountDeletionBlockReason }}
        </p>
        <template v-else>
          <p class="text-error font-semibold mb-2">{{ t('danger_modal_warning_irreversible') }}</p>
          <p v-if="accountEmail" class="mb-2 break-words">
            {{ t('danger_modal_delete_account_email', { email: accountEmail }) }}
          </p>
          <p>{{ t('danger_modal_delete_account_body') }}</p>
          <p class="mt-2">
            {{ t('danger_modal_delete_account_billing') }}
          </p>
        </template>
      </template>
      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                isDeleteAccountModalOpen = false
              }
            "
            >{{ $t({ key: 'common_cancel', ns: 'common' }) }}</UButton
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
            {{ t('danger_button_delete_account') }}</UButton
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
  const { data: session } = useAuth()
  const accountEmail = computed(() => session.value?.user?.email)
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
      return t.value('danger_error_impersonating')
    }

    if (coachingStore.isCoachingMode) {
      return t.value('danger_error_coaching')
    }

    return null
  })

  const accountDeletionBlocked = computed(() => !!accountDeletionBlockReason.value)

  function openDeleteAccountModal() {
    if (accountDeletionBlocked.value) {
      toast.add({
        title: t.value('danger_toast_delete_unavailable_title'),
        description:
          accountDeletionBlockReason.value || t.value('danger_toast_delete_unavailable_desc'),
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
        title: t.value('danger_toast_export_started_title'),
        description: t.value('danger_toast_export_started_desc'),
        color: 'success'
      })
    } catch (error) {
      console.error('Failed to export data', error)
      toast.add({
        title: t.value('danger_toast_failed_title'),
        description: t.value('danger_toast_export_failed'),
        color: 'error'
      })
    } finally {
      setTimeout(() => {
        exportingData.value = false
      }, 1000)
    }
  }

  function withPendingRemovals(description: string, result: { pendingCount?: number }) {
    return result.pendingCount
      ? `${description} ${t.value('danger_toast_removal_pending')}`
      : description
  }

  async function executeClearSchedule() {
    clearingSchedule.value = true
    try {
      const result: any = await $fetch<any, string & {}>('/api/plans/workouts/future', {
        method: 'DELETE'
      })

      toast.add({
        title: t.value('danger_toast_schedule_cleared_title'),
        description: withPendingRemovals(
          t.value('danger_toast_future_cleared_desc', { count: result.count }),
          result
        ),
        color: 'success'
      })
      isClearScheduleModalOpen.value = false
    } catch (error) {
      console.error('Failed to clear schedule', error)
      toast.add({
        title: t.value('danger_toast_failed_title'),
        description: t.value('danger_toast_future_failed'),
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
        title: t.value('danger_toast_schedule_cleared_title'),
        description: withPendingRemovals(
          t.value('danger_toast_past_cleared_desc', { count: result.count }),
          result
        ),
        color: 'success'
      })
      isClearPastScheduleModalOpen.value = false
    } catch (error) {
      console.error('Failed to clear past schedule', error)
      toast.add({
        title: t.value('danger_toast_failed_title'),
        description: t.value('danger_toast_past_failed'),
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
        title: t.value('danger_toast_orphaned_cleared_title'),
        description: withPendingRemovals(
          t.value('danger_toast_orphaned_cleared_desc', {
            local: result.localCount,
            remote: result.remoteCount
          }),
          result
        ),
        color: 'success'
      })
      isClearOrphanedScheduleModalOpen.value = false
    } catch (error) {
      console.error('Failed to clear orphaned workouts', error)
      toast.add({
        title: t.value('danger_toast_failed_title'),
        description: t.value('danger_toast_orphaned_failed'),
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
        title: t.value('danger_toast_ai_wiped_title'),
        description: t.value('danger_toast_ai_wiped_desc', {
          workouts: result.counts.workouts,
          recommendations: result.counts.recommendations
        }),
        color: 'success'
      })
      isWipeAnalysisModalOpen.value = false
    } catch (error) {
      console.error('Failed to wipe AI data', error)
      toast.add({
        title: t.value('danger_toast_failed_title'),
        description: t.value('danger_toast_ai_failed'),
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
        title: t.value('danger_toast_profiles_wiped_title'),
        description: t.value('danger_toast_profiles_wiped_desc', { count: result.count }),
        color: 'success'
      })
      isWipeProfilesModalOpen.value = false
    } catch (error) {
      console.error('Failed to wipe profiles', error)
      toast.add({
        title: t.value('danger_toast_failed_title'),
        description: t.value('danger_toast_profiles_failed'),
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
        title: t.value('danger_toast_activities_wiped_title'),
        description: t.value('danger_toast_activities_wiped_desc', {
          workouts: result.counts.workouts,
          fitFiles: result.counts.fitFiles
        }),
        color: 'success'
      })
      isWipeSyncedActivitiesModalOpen.value = false
    } catch (error) {
      console.error('Failed to wipe synced activities', error)
      toast.add({
        title: t.value('danger_toast_failed_title'),
        description: t.value('danger_toast_activities_failed'),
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
        title: t.value('danger_toast_wellness_wiped_title'),
        description: t.value('danger_toast_wellness_wiped_desc', { count: result.counts.wellness }),
        color: 'success'
      })
      isWipeWellnessModalOpen.value = false
    } catch (error) {
      console.error('Failed to wipe wellness data', error)
      toast.add({
        title: t.value('danger_toast_failed_title'),
        description: t.value('danger_toast_wellness_failed'),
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
        title: t.value('danger_toast_nutrition_wiped_title'),
        description: t.value('danger_toast_nutrition_wiped_desc', {
          nutrition: result.counts.nutrition,
          plans: result.counts.plans
        }),
        color: 'success'
      })
      isWipeNutritionModalOpen.value = false
    } catch (error) {
      console.error('Failed to wipe nutrition logs', error)
      toast.add({
        title: t.value('danger_toast_failed_title'),
        description: t.value('danger_toast_nutrition_failed'),
        color: 'error'
      })
    } finally {
      wipingNutrition.value = false
    }
  }

  async function executeDeleteAccount() {
    if (accountDeletionBlocked.value) {
      toast.add({
        title: t.value('danger_toast_delete_unavailable_title'),
        description:
          accountDeletionBlockReason.value || t.value('danger_toast_delete_unavailable_desc'),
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
        title: t.value('danger_toast_account_deleted_title'),
        description: t.value('danger_toast_account_deleted_desc'),
        color: 'success'
      })

      // Give a moment for the toast to be seen? No, just sign out.
      await logout('/login')
    } catch (error) {
      console.error('Failed to delete account', error)
      toast.add({
        title: t.value('danger_toast_failed_title'),
        description: t.value('danger_toast_delete_failed'),
        color: 'error'
      })
      deletingAccount.value = false
    }
  }
</script>
