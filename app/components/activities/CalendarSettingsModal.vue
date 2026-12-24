<template>
  <UModal
    v-model:open="isOpen"
    :title="t('calendar_settings_title')"
    :description="t('calendar_settings_desc')"
  >
    <template #content>
      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="text-base font-semibold leading-6 text-gray-900 dark:text-white">
              {{ t('calendar_settings_heading') }}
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
              {{ t('calendar_settings_visual') }}
            </h4>

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-gray-900 dark:text-white">
                  {{ t('calendar_settings_horizon') }}
                </div>
                <div class="text-xs text-muted">{{ t('calendar_settings_horizon_desc') }}</div>
              </div>
              <USwitch v-model="settings.showMetabolicWave" />
            </div>

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-gray-900 dark:text-white">
                  {{ t('calendar_settings_fuel_dot') }}
                </div>
                <div class="text-xs text-muted">
                  {{ t('calendar_settings_fuel_dot_desc') }}
                </div>
              </div>
              <USwitch v-model="settings.showFuelState" />
            </div>

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-gray-900 dark:text-white">
                  {{ t('calendar_settings_separator') }}
                </div>
                <div class="text-xs text-muted">{{ t('calendar_settings_separator_desc') }}</div>
              </div>
              <USwitch v-model="settings.showWeekSeparator" />
            </div>

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-gray-900 dark:text-white">
                  {{ t('calendar_settings_current_top') }}
                </div>
                <div class="text-xs text-muted">{{ t('calendar_settings_current_top_desc') }}</div>
              </div>
              <USwitch v-model="settings.reverseWeekOrder" />
            </div>

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-gray-900 dark:text-white">
                  {{ t('calendar_settings_time_aligned') }}
                </div>
                <div class="text-xs text-muted">
                  {{ t('calendar_settings_time_aligned_desc') }}
                </div>
              </div>
              <USwitch v-model="settings.alignActivitiesByTime" />
            </div>
          </div>

          <div class="border-t border-gray-200 dark:border-gray-800" />

          <div class="space-y-4">
            <h4 class="font-medium text-gray-900 dark:text-white text-sm">
              {{ t('calendar_settings_cell_info') }}
            </h4>

            <div class="flex items-center justify-between">
              <div class="text-sm font-medium text-gray-900 dark:text-white">
                {{ t('calendar_settings_wellness') }}
              </div>
              <USwitch v-model="settings.showWellness" />
            </div>

            <div class="flex items-center justify-between">
              <div class="text-sm font-medium text-gray-900 dark:text-white">
                {{ t('calendar_settings_nutrition') }}
              </div>
              <USwitch v-model="settings.showNutrition" />
            </div>

            <div class="flex items-center justify-between">
              <div class="text-sm font-medium text-gray-900 dark:text-white">
                {{ t('calendar_settings_tsb') }}
              </div>
              <USwitch v-model="settings.showTrainingStress" />
            </div>
          </div>
        </div>

        <template #footer>
          <div class="flex justify-end gap-3">
            <UButton
              color="neutral"
              variant="ghost"
              @click="
                () => {
                  void resetDefaults()
                }
              "
            >
              {{ t('calendar_settings_reset') }}
            </UButton>
            <UButton
              color="primary"
              @click="
                () => {
                  isOpen = false
                }
              "
            >
              {{ t('calendar_settings_done') }}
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

  const { t } = useTranslate('activities')

  const isOpen = defineModel<boolean>('open', { default: false })
  const userStore = useUserStore()

  const defaultSettings = {
    showMetabolicWave: false,
    showFuelState: true,
    showWeekSeparator: true,
    reverseWeekOrder: false,
    alignActivitiesByTime: false,
    showWellness: true,
    showNutrition: true,
    showTrainingStress: true
  }

  // Local state for the form, initialized from store
  const settings = ref(
    JSON.parse(
      JSON.stringify(userStore.user?.dashboardSettings?.activityCalendar || defaultSettings)
    )
  )

  // Update local state when modal opens or user store changes
  watch(
    () => isOpen.value,
    (open) => {
      if (open) {
        settings.value = JSON.parse(
          JSON.stringify(userStore.user?.dashboardSettings?.activityCalendar || defaultSettings)
        )
      }
    }
  )

  // Auto-save changes
  const saveSettings = useDebounceFn(async () => {
    // Merge with existing dashboard settings to avoid overwriting other widgets
    const currentDashboardSettings = userStore.user?.dashboardSettings || {}

    await userStore.updateDashboardSettings({
      ...currentDashboardSettings,
      activityCalendar: settings.value
    })
  }, 500)

  watch(
    settings,
    () => {
      saveSettings()
    },
    { deep: true }
  )

  function resetDefaults() {
    settings.value = JSON.parse(JSON.stringify(defaultSettings))
  }
</script>
