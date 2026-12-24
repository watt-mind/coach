<template>
  <UModal
    v-model:open="isOpen"
    :title="t('horizon_settings_title')"
    :description="t('horizon_settings_desc')"
  >
    <template #content>
      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="text-base font-semibold text-highlighted">
              {{ t('horizon_settings_title') }}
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
          <!-- Visuals -->
          <div class="space-y-4">
            <h4 class="text-sm font-semibold text-highlighted">
              {{ t('settings_visuals') }}
            </h4>

            <div class="flex items-center justify-between">
              <div class="text-sm font-medium text-highlighted">
                {{ t('settings_smooth') }}
              </div>
              <USwitch v-model="settings.smooth" :aria-label="t('settings_smooth')" />
            </div>

            <div class="flex items-center justify-between">
              <div class="text-sm font-medium text-highlighted">
                {{ t('settings_markers') }}
              </div>
              <USwitch v-model="settings.showMarkers" :aria-label="t('settings_markers')" />
            </div>

            <div class="flex items-center justify-between">
              <div class="text-sm font-medium text-highlighted">
                {{ t('settings_now_line') }}
              </div>
              <USwitch v-model="settings.showNowLine" :aria-label="t('settings_now_line')" />
            </div>

            <div class="flex items-center justify-between">
              <div class="text-sm font-medium text-highlighted">
                {{ t('settings_projected') }}
              </div>
              <USwitch v-model="settings.showProjected" :aria-label="t('settings_projected')" />
            </div>

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-highlighted">
                  {{ t('settings_heatmap') }}
                </div>
                <div class="text-xs text-muted">{{ t('settings_heatmap_desc') }}</div>
              </div>
              <USwitch v-model="settings.showWorkoutBars" :aria-label="t('settings_heatmap')" />
            </div>

            <div class="space-y-2">
              <div class="flex items-center justify-between">
                <div class="text-sm font-medium text-highlighted">
                  {{ t('settings_opacity') }}
                </div>
                <span class="text-xs text-muted"
                  >{{ Math.round((settings.opacity || 0) * 100) }}%</span
                >
              </div>
              <USlider
                :aria-label="t('settings_opacity')"
                :model-value="(settings.opacity || 0) * 100"
                :min="0"
                :max="100"
                :step="1"
                size="sm"
                @update:model-value="
                  (val) => {
                    if (val !== undefined)
                      settings.opacity = Array.isArray(val) ? val[0] / 100 : val / 100
                  }
                "
              />
            </div>
          </div>

          <!-- Scaling -->
          <div class="border-t border-default pt-6 space-y-4">
            <h4 class="text-sm font-semibold text-highlighted">
              {{ t('settings_scaling') }}
            </h4>
            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-highlighted">
                  {{ t('settings_yaxis') }}
                </div>
                <div class="text-xs text-muted">{{ t('settings_yaxis_desc') }}</div>
              </div>
              <USelect
                v-model="settings.yScale"
                :aria-label="t('settings_yaxis')"
                :items="[
                  { label: t('scale_fixed_range'), value: 'fixed' },
                  { label: t('scale_dynamic_zoom'), value: 'dynamic' }
                ]"
                size="sm"
                class="w-40"
                color="neutral"
                variant="outline"
              />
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

  // Default structure for horizon settings
  const defaultSettings = {
    smooth: true,
    opacity: 0.1,
    showMarkers: true,
    showNowLine: true,
    showProjected: true,
    showWorkoutBars: true,
    yScale: 'dynamic'
  }

  // Local state
  const settings = ref({
    ...defaultSettings,
    ...(userStore.user?.dashboardSettings?.nutritionCharts?.horizon || {})
  })

  // Sync with store when modal opens
  watch(
    () => isOpen.value,
    (open) => {
      if (open) {
        settings.value = {
          ...defaultSettings,
          ...(userStore.user?.dashboardSettings?.nutritionCharts?.horizon || {})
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
        horizon: {
          ...currentNutritionCharts.horizon,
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
