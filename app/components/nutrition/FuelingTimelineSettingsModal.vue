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
            <h3 class="text-base font-semibold text-highlighted">
              {{ t('timeline_settings_heading') }}
            </h3>
            <UButton
              :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
              icon="i-ph-x-bold"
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
            <h4 class="text-sm font-semibold text-highlighted">
              {{ t('display_options') }}
            </h4>

            <div class="flex items-center justify-between">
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

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-highlighted">
                  {{ t('hide_empty') }}
                </div>
                <div class="text-xs text-muted">{{ t('hide_empty_desc') }}</div>
              </div>
              <USwitch v-model="settings.hideEmptyWindows" :aria-label="t('hide_empty')" />
            </div>

            <div class="flex items-center justify-between">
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

            <div class="flex items-center justify-between">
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

            <div class="flex items-center justify-between">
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

            <div class="flex items-center justify-between">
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
