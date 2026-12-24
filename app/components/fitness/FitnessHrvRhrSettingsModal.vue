<template>
  <UModal
    v-model:open="isOpen"
    :title="t('hrv_modal_title')"
    :description="t('hrv_modal_description')"
  >
    <template #content>
      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="text-base font-semibold text-highlighted">
              {{ t('hrv_modal_heading') }}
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

        <div class="space-y-6 max-h-[70vh] overflow-y-auto p-1">
          <!-- Baseline Calculations -->
          <div class="space-y-4">
            <h4 class="text-sm font-semibold text-primary">
              {{ t('hrv_modal_baseline_logic') }}
            </h4>

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-highlighted">
                  {{ t('hrv_modal_window') }}
                </div>
                <div class="text-xs text-muted">{{ t('hrv_modal_window_help') }}</div>
              </div>
              <USelect
                v-model.number="settings.baselineDays"
                :aria-label="t('hrv_modal_window')"
                :items="[
                  { label: t('period_7_days'), value: 7 },
                  { label: t('period_14_days'), value: 14 },
                  { label: t('period_30_days'), value: 30 },
                  { label: t('hrv_modal_42_days'), value: 42 }
                ]"
                size="sm"
                class="w-28"
              />
            </div>

            <div class="space-y-2">
              <div class="flex items-center justify-between">
                <div class="text-sm font-medium text-highlighted">
                  {{ t('hrv_modal_range_width') }}
                </div>
                <span class="text-xs font-semibold text-primary"
                  >{{ settings.stdDevMultiplier }}x σ</span
                >
              </div>
              <USlider
                :aria-label="t('hrv_modal_range_width')"
                :model-value="settings.stdDevMultiplier * 10"
                :min="5"
                :max="20"
                :step="1"
                size="sm"
                @update:model-value="
                  (val) =>
                    (settings.stdDevMultiplier = Array.isArray(val)
                      ? (val[0] || 0) / 10
                      : (val || 0) / 10)
                "
              />
            </div>
          </div>

          <USeparator />

          <!-- Visualization -->
          <div class="space-y-4">
            <h4 class="text-sm font-semibold text-primary">
              {{ t('hrv_modal_visualization') }}
            </h4>

            <div class="flex items-center justify-between">
              <div class="text-sm font-medium text-highlighted">
                {{ t('chart_modal_chart_type') }}
              </div>
              <USelect
                v-model="settings.type"
                :aria-label="t('chart_modal_chart_type')"
                :items="[
                  { label: t('chart_modal_line'), value: 'line' },
                  { label: t('chart_modal_bar'), value: 'bar' }
                ]"
                size="sm"
                class="w-32"
              />
            </div>

            <div class="flex items-center justify-between">
              <div class="text-sm font-medium text-highlighted">
                {{ t('chart_modal_y_scaling') }}
              </div>
              <USelect
                v-model="settings.yScale"
                :aria-label="t('chart_modal_y_scaling')"
                :items="[
                  { label: t('chart_modal_scale_dynamic'), value: 'dynamic' },
                  { label: t('chart_modal_scale_fixed'), value: 'fixed' }
                ]"
                size="sm"
                class="w-32"
              />
            </div>

            <div v-if="settings.yScale === 'fixed'" class="space-y-2">
              <div class="flex items-center justify-between">
                <div class="text-sm font-medium text-highlighted">
                  {{ t('hrv_modal_axis_min') }}
                </div>
                <span class="text-xs font-semibold text-primary">{{ settings.hrvMin }}ms</span>
              </div>
              <USlider
                v-model="settings.hrvMin"
                :aria-label="t('hrv_modal_axis_min')"
                :min="0"
                :max="100"
                :step="5"
                size="sm"
              />
            </div>

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-highlighted">
                  {{ t('hrv_modal_inverse') }}
                </div>
                <div class="text-xs text-muted">{{ t('hrv_modal_inverse_help') }}</div>
              </div>
              <USwitch v-model="settings.inverseRhr" :aria-label="t('hrv_modal_inverse')" />
            </div>

            <div class="flex items-center justify-between">
              <div class="text-sm font-medium text-highlighted">
                {{ t('hrv_modal_line_smoothing') }}
              </div>
              <USwitch v-model="settings.smooth" :aria-label="t('hrv_modal_line_smoothing')" />
            </div>

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-highlighted">
                  {{ t('hrv_modal_sleep_bars') }}
                </div>
                <div class="text-xs text-muted">{{ t('hrv_modal_sleep_bars_help') }}</div>
              </div>
              <USwitch v-model="settings.showSleepBars" :aria-label="t('hrv_modal_sleep_bars')" />
            </div>

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-highlighted">
                  {{ t('chart_modal_show_labels') }}
                </div>
                <div class="text-xs text-muted">{{ t('chart_modal_show_labels_help') }}</div>
              </div>
              <USwitch v-model="settings.showLabels" :aria-label="t('chart_modal_show_labels')" />
            </div>

            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-highlighted">
                  {{ t('hrv_modal_axis_titles') }}
                </div>
                <div class="text-xs text-muted">{{ t('hrv_modal_axis_titles_help') }}</div>
              </div>
              <USwitch v-model="settings.showAxisTitles" :aria-label="t('hrv_modal_axis_titles')" />
            </div>

            <div class="space-y-2">
              <div class="flex items-center justify-between">
                <div class="text-sm font-medium text-highlighted">
                  {{ t('hrv_modal_area_opacity') }}
                </div>
                <span class="text-xs text-muted"
                  >{{ Math.round((settings.opacity || 0) * 100) }}%</span
                >
              </div>
              <USlider
                :aria-label="t('hrv_modal_area_opacity')"
                :model-value="(settings.opacity || 0) * 100"
                :min="0"
                :max="50"
                :step="1"
                size="sm"
                @update:model-value="
                  (val) =>
                    (settings.opacity = Array.isArray(val) ? (val[0] || 0) / 100 : (val || 0) / 100)
                "
              />
            </div>
          </div>

          <USeparator />

          <!-- Overlays -->
          <div class="space-y-4">
            <h4 class="text-sm font-semibold text-primary">
              {{ t('hrv_modal_overlays') }}
            </h4>
            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-highlighted">
                  {{ t('chart_modal_wellness_events') }}
                </div>
                <div class="text-xs text-muted">
                  {{ t('hrv_modal_wellness_help') }}
                </div>
              </div>
              <USwitch
                v-model="settings.showWellnessEvents"
                :aria-label="t('chart_modal_wellness_events')"
              />
            </div>
            <div v-if="settings.showWellnessEvents" class="pl-4 space-y-3">
              <div class="flex items-center justify-between">
                <div class="text-xs font-medium text-default">
                  {{ t('chart_modal_daily_checkins') }}
                </div>
                <USwitch
                  v-model="settings.showDailyCheckins"
                  :aria-label="t('chart_modal_daily_checkins')"
                  size="xs"
                />
              </div>
            </div>
            <div class="grid grid-cols-2 gap-3">
              <UCheckbox v-model="settings.showAlcohol" :label="t('hrv_chart_event_alcohol')" />
              <UCheckbox v-model="settings.showStrain" :label="t('hrv_chart_event_high_strain')" />
              <UCheckbox v-model="settings.showIllness" :label="t('hrv_chart_event_sickness')" />
              <UCheckbox v-model="settings.showSleep" :label="t('hrv_chart_event_poor_sleep')" />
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
              >{{ t('hrv_modal_reset') }}</UButton
            >
            <UButton
              color="primary"
              @click="
                () => {
                  isOpen = false
                }
              "
            >
              {{ t('settings_done') }}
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

  const { t } = useTranslate('fitness')

  const isOpen = defineModel<boolean>('open', { default: false })
  const userStore = useUserStore()

  const defaultSettings = {
    type: 'line',
    baselineDays: 30,
    stdDevMultiplier: 1.0,
    yScale: 'dynamic',
    hrvMin: 0,
    inverseRhr: false,
    smooth: true,
    showSleepBars: false,
    showLabels: false,
    showAxisTitles: true,
    showBand: true,
    opacity: 0.05,
    showWellnessEvents: true,
    showDailyCheckins: true,
    showAlcohol: true,
    showStrain: true,
    showIllness: true,
    showSleep: true
  }

  const settings = ref({
    ...defaultSettings,
    ...(userStore.user?.dashboardSettings?.fitnessCharts?.hrvRhrDual || {})
  })

  watch(
    () => isOpen.value,
    (open) => {
      if (open) {
        settings.value = {
          ...defaultSettings,
          ...(userStore.user?.dashboardSettings?.fitnessCharts?.hrvRhrDual || {})
        }
      }
    }
  )

  function resetDefaults() {
    settings.value = { ...defaultSettings }
  }

  const saveSettings = useDebounceFn(async () => {
    const currentFitnessCharts = userStore.user?.dashboardSettings?.fitnessCharts || {}
    const currentDashboardSettings = userStore.user?.dashboardSettings || {}

    await userStore.updateDashboardSettings({
      ...currentDashboardSettings,
      fitnessCharts: {
        ...currentFitnessCharts,
        hrvRhrDual: settings.value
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
