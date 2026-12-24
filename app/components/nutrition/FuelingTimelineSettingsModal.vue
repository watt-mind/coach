<template>
  <UModal
    v-model:open="isOpen"
    :title="t('timeline_settings_title')"
    :description="t('timeline_settings_desc')"
  >
    <template #content>
      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="text-base font-semibold leading-6 text-gray-900 dark:text-white">
              {{ t('timeline_settings_heading') }}
            </h3>
            <UButton
              :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
              icon="i-heroicons-x-mark"
              color="neutral"
              variant="ghost"
              @click="
                () => {
                  isOpen = false
                }
              "
            />
          </div>
        </template>

        <div class="space-y-6">
          <div class="space-y-4">
            <h4 class="font-medium text-gray-900 dark:text-white text-sm">
              {{ t('display_options') }}
            </h4>

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-gray-900 dark:text-white">
                  {{ t('latest_first') }}
                </div>
                <div class="text-xs text-muted">
                  {{ t('latest_first_desc') }}
                </div>
              </div>
              <USwitch v-model="settings.sortLatestFirst" />
            </div>

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-gray-900 dark:text-white">
                  {{ t('hide_empty') }}
                </div>
                <div class="text-xs text-muted">{{ t('hide_empty_desc') }}</div>
              </div>
              <USwitch v-model="settings.hideEmptyWindows" />
            </div>

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-gray-900 dark:text-white">
                  {{ t('hide_hydration') }}
                </div>
                <div class="text-xs text-muted">
                  {{ t('hide_hydration_desc') }}
                </div>
              </div>
              <USwitch v-model="settings.hideHydration" />
            </div>

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-gray-900 dark:text-white">
                  {{ t('hide_past') }}
                </div>
                <div class="text-xs text-muted">
                  {{ t('hide_past_desc') }}
                </div>
              </div>
              <USwitch v-model="settings.hidePastSuggestions" />
            </div>

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-gray-900 dark:text-white">
                  {{ t('simplify_sessions') }}
                </div>
                <div class="text-xs text-muted">
                  {{ t('simplify_sessions_desc') }}
                </div>
              </div>
              <USwitch v-model="settings.mergeWindows" />
            </div>

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-gray-900 dark:text-white">
                  {{ t('show_supplements') }}
                </div>
                <div class="text-xs text-muted">
                  {{ t('show_supplements_desc') }}
                </div>
              </div>
              <USwitch v-model="settings.showSupplements" />
            </div>
          </div>
        </div>

        <template #footer>
          <div class="flex justify-end gap-3">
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
          </div>
        </template>
      </UCard>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { useDebounceFn } from '@vueuse/core'

  const { t } = useTranslate('nutrition')

  const isOpen = defineModel<boolean>('open', { default: false })
  const userStore = useUserStore()

  // Default structure for timeline settings
  const defaultSettings = {
    sortLatestFirst: true,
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
    const currentNutritionCharts = userStore.user?.dashboardSettings?.nutritionCharts || {}
    const currentDashboardSettings = userStore.user?.dashboardSettings || {}

    await userStore.updateDashboardSettings({
      ...currentDashboardSettings,
      nutritionCharts: {
        ...currentNutritionCharts,
        timeline: {
          ...currentNutritionCharts.timeline,
          ...settings.value
        }
      }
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
