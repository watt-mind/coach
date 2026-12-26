<template>
  <UModal
    v-model:open="isOpen"
    :title="t('calendar_settings_title')"
    :description="t('calendar_settings_desc')"
  >
    <template #body>
      <div class="space-y-6">
        <div class="divide-y divide-default">
          <h3 class="pb-2 text-sm font-semibold text-highlighted">
            {{ t('calendar_settings_visual') }}
          </h3>

          <div class="flex items-center justify-between gap-4 py-3">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-highlighted">
                {{ t('calendar_settings_horizon') }}
              </div>
              <div class="text-xs text-muted">{{ t('calendar_settings_horizon_desc') }}</div>
            </div>
            <USwitch
              v-model="settings.showMetabolicWave"
              :aria-label="t('calendar_settings_horizon')"
            />
          </div>

          <div class="flex items-center justify-between gap-4 py-3">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-highlighted">
                {{ t('calendar_settings_fuel_dot') }}
              </div>
              <div class="text-xs text-muted">
                {{ t('calendar_settings_fuel_dot_desc') }}
              </div>
            </div>
            <USwitch
              v-model="settings.showFuelState"
              :aria-label="t('calendar_settings_fuel_dot')"
            />
          </div>

          <div class="flex items-center justify-between gap-4 py-3">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-highlighted">
                {{ t('calendar_settings_separator') }}
              </div>
              <div class="text-xs text-muted">{{ t('calendar_settings_separator_desc') }}</div>
            </div>
            <USwitch
              v-model="settings.showWeekSeparator"
              :aria-label="t('calendar_settings_separator')"
            />
          </div>

          <div class="flex items-center justify-between gap-4 py-3">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-highlighted">
                {{ t('calendar_settings_current_top') }}
              </div>
              <div class="text-xs text-muted">{{ t('calendar_settings_current_top_desc') }}</div>
            </div>
            <USwitch
              v-model="settings.reverseWeekOrder"
              :aria-label="t('calendar_settings_current_top')"
            />
          </div>

          <div class="flex items-center justify-between gap-4 py-3">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-highlighted">
                {{ t('calendar_settings_time_aligned') }}
              </div>
              <div class="text-xs text-muted">
                {{ t('calendar_settings_time_aligned_desc') }}
              </div>
            </div>
            <USwitch
              v-model="settings.alignActivitiesByTime"
              :aria-label="t('calendar_settings_time_aligned')"
            />
          </div>
        </div>

        <div class="border-t border-default" />

        <div class="divide-y divide-default">
          <h3 class="pb-2 text-sm font-semibold text-highlighted">
            {{ t('calendar_settings_cell_info') }}
          </h3>
          <p class="py-2 text-xs text-muted">{{ t('calendar_settings_cell_info_desc') }}</p>

          <div class="flex items-center justify-between gap-4 py-3">
            <div class="text-sm font-medium text-highlighted">
              {{ t('calendar_settings_wellness') }}
            </div>
            <USwitch
              v-model="settings.showWellness"
              :aria-label="t('calendar_settings_wellness')"
            />
          </div>

          <div class="flex items-center justify-between gap-4 py-3">
            <div class="text-sm font-medium text-highlighted">
              {{ t('calendar_settings_nutrition') }}
            </div>
            <USwitch
              v-model="settings.showNutrition"
              :aria-label="t('calendar_settings_nutrition')"
            />
          </div>

          <div class="flex items-center justify-between gap-4 py-3">
            <div class="text-sm font-medium text-highlighted">
              {{ t('calendar_settings_tsb') }}
            </div>
            <USwitch
              v-model="settings.showTrainingStress"
              :aria-label="t('calendar_settings_tsb')"
            />
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <UButton
        color="neutral"
        variant="ghost"
        class="me-auto"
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
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  import { useDebounceFn } from '@vueuse/core'
  import { resolveCalendarSettings } from '~/utils/calendar-settings'

  const { t } = useTranslate('activities')

  const isOpen = defineModel<boolean>('open', { default: false })
  const userStore = useUserStore()

  // Local state for the form, initialized from store
  const settings = ref(resolveCalendarSettings(userStore.user?.dashboardSettings?.activityCalendar))

  // Update local state when modal opens or user store changes
  watch(
    () => isOpen.value,
    (open) => {
      if (open) {
        settings.value = resolveCalendarSettings(
          userStore.user?.dashboardSettings?.activityCalendar
        )
      }
    }
  )

  // Auto-save changes
  let unsaved = false

  async function persist() {
    if (!unsaved) return
    unsaved = false
    // Merge with existing dashboard settings to avoid overwriting other widgets
    const currentDashboardSettings = userStore.user?.dashboardSettings || {}

    await userStore
      .updateDashboardSettings({
        ...currentDashboardSettings,
        activityCalendar: settings.value
      })
      // The store tells the athlete and puts the old settings back
      .catch(() => {})
  }

  const saveSettings = useDebounceFn(persist, 500)

  watch(
    settings,
    () => {
      unsaved = true
      saveSettings()
    },
    { deep: true }
  )

  // Reopening reads the store, so it must have the change by then
  watch(isOpen, (open) => {
    if (!open) void persist()
  })

  function resetDefaults() {
    settings.value = resolveCalendarSettings()
  }
</script>
