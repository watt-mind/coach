<template>
  <UModal
    v-model:open="isOpen"
    :title="t('monthly_comparison_settings_title')"
    :description="t('monthly_comparison_settings_description')"
  >
    <template #content>
      <UCard :ui="{ body: 'p-0 sm:p-6' }">
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="text-base font-semibold text-highlighted">
              {{ t('monthly_comparison_settings_heading') }}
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

        <div class="p-4 sm:p-0 space-y-6 overflow-y-auto max-h-[70vh]">
          <p class="text-sm text-muted">
            {{ t('monthly_comparison_settings_intro') }}
          </p>

          <!-- Display Toggles -->
          <div class="space-y-3">
            <h4 class="text-sm font-semibold text-highlighted">
              {{ t('monthly_comparison_visual_options') }}
            </h4>
            <div class="border rounded-lg border-default bg-default divide-y divide-default">
              <div class="flex items-center justify-between p-3">
                <div class="flex flex-col">
                  <span class="text-sm font-medium">{{ t('monthly_comparison_smooth') }}</span>
                  <span class="text-2xs text-muted font-mono">{{
                    t('monthly_comparison_smooth_help')
                  }}</span>
                </div>
                <USwitch v-model="settings.smooth" :aria-label="t('monthly_comparison_smooth')" />
              </div>
              <div class="flex items-center justify-between p-3">
                <div class="flex flex-col">
                  <span class="text-sm font-medium">{{
                    t('monthly_comparison_show_last_month')
                  }}</span>
                  <span class="text-2xs text-muted font-mono">{{
                    t('monthly_comparison_show_last_month_help')
                  }}</span>
                </div>
                <USwitch
                  v-model="settings.showComparison"
                  :aria-label="t('monthly_comparison_show_last_month')"
                />
              </div>
              <div class="flex items-center justify-between p-3">
                <div class="flex flex-col">
                  <span class="text-sm font-medium">{{
                    t('monthly_comparison_show_planned')
                  }}</span>
                  <span class="text-2xs text-muted font-mono">{{
                    t('monthly_comparison_show_planned_help')
                  }}</span>
                </div>
                <USwitch
                  v-model="settings.showPlanned"
                  :aria-label="t('monthly_comparison_show_planned')"
                />
              </div>
              <div class="flex items-center justify-between p-3">
                <div class="flex flex-col">
                  <span class="text-sm font-medium">{{
                    t('monthly_comparison_show_projection')
                  }}</span>
                  <span class="text-2xs text-muted font-mono">{{
                    t('monthly_comparison_show_projection_help')
                  }}</span>
                </div>
                <USwitch
                  v-model="settings.showProjection"
                  :aria-label="t('monthly_comparison_show_projection')"
                />
              </div>
              <div class="flex items-center justify-between p-3">
                <div class="flex flex-col">
                  <span class="text-sm font-medium">{{ t('monthly_comparison_show_footer') }}</span>
                  <span class="text-2xs text-muted font-mono">{{
                    t('monthly_comparison_show_footer_help')
                  }}</span>
                </div>
                <USwitch
                  v-model="settings.showFooter"
                  :aria-label="t('monthly_comparison_show_footer')"
                />
              </div>
            </div>
          </div>

          <!-- Monthly Targets -->
          <div class="space-y-3">
            <h4 class="text-sm font-semibold text-highlighted">
              {{ t('monthly_comparison_targets') }}
            </h4>
            <div class="space-y-4">
              <UFormField :label="t('monthly_comparison_target_tss')">
                <UInput
                  v-model.number="settings.targets.tss"
                  type="number"
                  :placeholder="t('monthly_comparison_target_placeholder', { value: 1500 })"
                />
              </UFormField>
              <UFormField :label="t('monthly_comparison_target_distance', { unit: distanceUnit })">
                <UInput
                  v-model.number="distanceTarget"
                  type="number"
                  :placeholder="
                    t('monthly_comparison_target_placeholder', {
                      value: Math.round(distanceInputValue(500, units)!)
                    })
                  "
                />
              </UFormField>
              <UFormField :label="t('monthly_comparison_target_duration')">
                <UInput
                  v-model.number="settings.targets.duration"
                  type="number"
                  :placeholder="t('monthly_comparison_target_placeholder', { value: 40 })"
                />
              </UFormField>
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
              {{ t('monthly_comparison_reset') }}
            </UButton>
            <UButton
              color="primary"
              @click="
                () => {
                  isOpen = false
                }
              "
            >
              {{ t('monthly_comparison_done') }}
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
  import { distanceInputToKm, distanceInputValue } from '~/utils/display-units'

  const { t } = useTranslate('dashboard')
  const isOpen = defineModel<boolean>('open', { default: false })
  const userStore = useUserStore()

  const defaultSettings = {
    smooth: true,
    showComparison: true,
    showFooter: true,
    showProjection: false,
    showPlanned: false,
    targets: {
      tss: null,
      distance: null,
      duration: null
    }
  }

  // Local state for the form, initialized from store
  const settings = ref(JSON.parse(JSON.stringify(defaultSettings)))

  watch(
    () => isOpen.value,
    (open) => {
      if (open) {
        const stored = userStore.user?.dashboardSettings?.monthlyComparison
        if (stored) {
          settings.value = {
            ...defaultSettings,
            ...stored,
            targets: { ...defaultSettings.targets, ...(stored.targets || {}) }
          }
        }
      }
    },
    { immediate: true }
  )

  // Typed in the athlete's unit, stored in kilometres.
  const { units, distanceUnit } = useDistanceUnits()
  const distanceTarget = computed({
    get: () => distanceInputValue(settings.value.targets.distance, units.value),
    set: (value) => {
      settings.value.targets.distance = distanceInputToKm(value, units.value)
    }
  })

  // Auto-save changes
  const saveSettings = useDebounceFn(async () => {
    const currentDashboardSettings = userStore.user?.dashboardSettings || {}
    const currentCompSettings = currentDashboardSettings.monthlyComparison || {}

    await userStore.updateDashboardSettings({
      ...currentDashboardSettings,
      monthlyComparison: {
        ...currentCompSettings,
        ...settings.value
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

  function resetDefaults() {
    settings.value = JSON.parse(JSON.stringify(defaultSettings))
  }
</script>
