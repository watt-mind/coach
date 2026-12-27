<template>
  <UModal
    v-model:open="isOpen"
    :title="t('timeline_settings_title')"
    :description="t('timeline_settings_desc')"
  >
    <template #body>
      <div class="space-y-6">
        <div class="divide-y divide-default">
          <h4 class="pb-2 text-sm font-semibold text-highlighted">
            {{ t('display_options') }}
          </h4>

          <div class="flex items-center justify-between gap-4 py-3">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-highlighted">
                {{ t('latest_first') }}
              </div>
              <div class="text-xs text-muted">
                {{ t('latest_first_desc') }}
              </div>
            </div>
            <USwitch v-model="settings.sortLatestFirst" :aria-label="t('latest_first')" />
          </div>

          <div class="flex items-center justify-between gap-4 py-3">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-highlighted">
                {{ t('hide_empty') }}
              </div>
              <div class="text-xs text-muted">{{ t('hide_empty_desc') }}</div>
            </div>
            <USwitch v-model="settings.hideEmptyWindows" :aria-label="t('hide_empty')" />
          </div>

          <div class="flex items-center justify-between gap-4 py-3">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-highlighted">
                {{ t('hide_hydration') }}
              </div>
              <div class="text-xs text-muted">
                {{ t('hide_hydration_desc') }}
              </div>
            </div>
            <USwitch v-model="settings.hideHydration" :aria-label="t('hide_hydration')" />
          </div>

          <div class="flex items-center justify-between gap-4 py-3">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-highlighted">
                {{ t('hide_past') }}
              </div>
              <div class="text-xs text-muted">
                {{ t('hide_past_desc') }}
              </div>
            </div>
            <USwitch v-model="settings.hidePastSuggestions" :aria-label="t('hide_past')" />
          </div>

          <div class="flex items-center justify-between gap-4 py-3">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-highlighted">
                {{ t('simplify_sessions') }}
              </div>
              <div class="text-xs text-muted">
                {{ t('simplify_sessions_desc') }}
              </div>
            </div>
            <USwitch v-model="settings.mergeWindows" :aria-label="t('simplify_sessions')" />
          </div>

          <div class="flex items-center justify-between gap-4 py-3">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-highlighted">
                {{ t('show_supplements') }}
              </div>
              <div class="text-xs text-muted">
                {{ t('show_supplements_desc') }}
              </div>
            </div>
            <USwitch v-model="settings.showSupplements" :aria-label="t('show_supplements')" />
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <UButton color="neutral" variant="ghost" class="me-auto" @click="resetSettings">
        {{ tFitness('settings_reset') }}
      </UButton>
      <UButton
        color="primary"
        @click="
          () => {
            isOpen = false
          }
        "
      >
        {{ t('btn_done') }}
      </UButton>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { useDebounceFn } from '@vueuse/core'

  const { t } = useTranslate('nutrition')
  const { t: tFitness } = useTranslate('fitness')

  const isOpen = defineModel<boolean>('open', { default: false })
  const userStore = useUserStore()

  // Default structure for timeline settings
  const defaultSettings = {
    sortLatestFirst: false,
    hideEmptyWindows: false,
    hideHydration: false,
    hidePastSuggestions: true,
    showSupplements: true,
    mergeWindows: true
  }

  // Local state
  const settings = ref({
    ...defaultSettings,
    ...(userStore.user?.dashboardSettings?.nutritionCharts?.timeline || {})
  })

  function resetSettings() {
    settings.value = { ...defaultSettings }
  }

  // Sync with store when modal opens
  watch(
    () => isOpen.value,
    (open) => {
      if (open) {
        settings.value = {
          ...defaultSettings,
          ...(userStore.user?.dashboardSettings?.nutritionCharts?.timeline || {})
        }
      }
    }
  )

  // Auto-save changes
  const saveSettings = useDebounceFn(async () => {
    const stored = userStore.user?.dashboardSettings?.nutritionCharts?.timeline
    // Opening the dialog fills the form, which is no change to save.
    if (JSON.stringify(settings.value) === JSON.stringify({ ...defaultSettings, ...stored })) return
    // Only this chart: the others can have been changed in another tab.
    await userStore.updateDashboardSettings({
      nutritionCharts: { timeline: { ...stored, ...settings.value } }
    })
  }, 500)

  watch(
    settings,
    () => {
      saveSettings()
    },
    { deep: true }
  )
</script>
