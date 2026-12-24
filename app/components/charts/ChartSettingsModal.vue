<template>
  <UModal v-model:open="isOpen" :title="t('chart_settings_title', { title })">
    <template #body>
      <div class="space-y-6">
        <!-- Common Settings -->
        <div class="space-y-4">
          <h4 class="font-medium text-gray-900 dark:text-white text-sm">
            {{ t('chart_settings_visuals') }}
          </h4>
          <div class="flex items-center justify-between">
            <div class="text-sm font-medium text-gray-900 dark:text-white">
              {{ t('chart_settings_type') }}
            </div>
            <USelect
              v-model="settings.type"
              :items="chartTypeOptions"
              size="sm"
              class="w-32"
              color="neutral"
              variant="outline"
            />
          </div>

          <div v-if="settings.type === 'line'" class="flex items-center justify-between">
            <div class="text-sm font-medium text-gray-900 dark:text-white">
              {{ t('chart_settings_smoothing') }}
            </div>
            <USwitch v-model="settings.smooth" />
          </div>

          <div class="flex items-center justify-between">
            <div class="text-sm font-medium text-gray-900 dark:text-white">
              {{ t('chart_settings_points') }}
            </div>
            <USwitch v-model="settings.showPoints" />
          </div>

          <div class="flex items-center justify-between">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-gray-900 dark:text-white">
                {{ t('chart_settings_labels') }}
              </div>
              <div class="text-xs text-muted">{{ t('chart_settings_labels_hint') }}</div>
            </div>
            <USwitch v-model="settings.showLabels" />
          </div>

          <div v-if="showFreshnessBandsOption" class="flex items-center justify-between">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-gray-900 dark:text-white">
                {{ t('chart_settings_freshness') }}
              </div>
              <div class="text-xs text-muted">{{ t('chart_settings_freshness_hint') }}</div>
            </div>
            <USwitch v-model="settings.showFreshnessBands" />
          </div>

          <div v-if="showEstimatedFtpOption" class="flex items-center justify-between">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-gray-900 dark:text-white">
                {{ t('chart_settings_ftp') }}
              </div>
              <div class="text-xs text-muted">{{ t('chart_settings_ftp_hint') }}</div>
            </div>
            <USwitch v-model="settings.showEstimatedFtp" />
          </div>

          <div v-if="showWellnessEventsOption" class="flex items-center justify-between">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-gray-900 dark:text-white">
                {{ t('chart_settings_wellness') }}
              </div>
              <div class="text-xs text-muted">{{ t('chart_settings_wellness_hint') }}</div>
            </div>
            <USwitch v-model="settings.showWellnessEvents" />
          </div>

          <!-- Wellness Event Filters -->
          <div
            v-if="showWellnessEventsOption && settings.showWellnessEvents"
            class="pl-4 space-y-3"
          >
            <div class="flex items-center justify-between">
              <div class="text-xs font-medium text-gray-700 dark:text-gray-300">
                {{ t('chart_settings_checkins') }}
              </div>
              <USwitch v-model="settings.showDailyCheckins" size="xs" />
            </div>
          </div>

          <div class="space-y-2">
            <div class="flex items-center justify-between">
              <div class="text-sm font-medium text-gray-900 dark:text-white">
                {{ t('chart_settings_opacity') }}
              </div>
              <span class="text-xs text-muted"
                >{{ Math.round((settings.opacity || 0) * 100) }}%</span
              >
            </div>
            <USlider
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

        <!-- Scaling Settings -->
        <div class="border-t border-gray-200 dark:border-gray-800 pt-6 space-y-4">
          <h4 class="font-medium text-gray-900 dark:text-white text-sm">
            {{ t('chart_settings_scaling') }}
          </h4>
          <div class="flex items-center justify-between">
            <div class="text-sm font-medium text-gray-900 dark:text-white">
              {{ t('chart_settings_y_scale') }}
            </div>
            <USelect
              v-model="settings.yScale"
              :items="[
                { label: t('chart_settings_dynamic'), value: 'dynamic' },
                { label: t('chart_settings_fixed'), value: 'fixed' }
              ]"
              size="sm"
              class="w-32"
              color="neutral"
              variant="outline"
            />
          </div>

          <div v-if="settings.yScale === 'fixed'" class="space-y-2">
            <div class="flex items-center justify-between">
              <div class="text-sm font-medium text-gray-900 dark:text-white">
                {{ t('chart_settings_axis_min') }}
              </div>
              <span class="text-xs font-bold text-primary-500"
                >{{ settings.yMin || 0 }}{{ unit }}</span
              >
            </div>
            <USlider v-model="settings.yMin" :min="0" :max="max" :step="step" size="sm" />
          </div>
        </div>

        <!-- Target Line -->
        <div
          v-if="showTargetOption"
          class="border-t border-gray-200 dark:border-gray-800 pt-6 space-y-4"
        >
          <h4 class="font-medium text-gray-900 dark:text-white text-sm">
            {{ t('chart_settings_goals') }}
          </h4>
          <div class="space-y-3">
            <div class="flex items-center justify-between">
              <div class="text-sm font-medium text-gray-900 dark:text-white">
                {{ t('chart_settings_target_line') }}
              </div>
              <USwitch v-model="settings.showTarget" />
            </div>
            <div v-if="settings.showTarget" class="flex items-center gap-3">
              <UInput
                v-model.number="settings.targetValue"
                type="number"
                size="sm"
                :placeholder="t('chart_settings_target_placeholder')"
                class="w-full"
              />
            </div>
          </div>
        </div>

        <!-- Analysis Overlays -->
        <div
          v-if="showOverlays"
          class="border-t border-gray-200 dark:border-gray-800 pt-6 space-y-4"
        >
          <h4 class="font-medium text-gray-900 dark:text-white text-sm">
            {{ t('chart_settings_overlays') }}
          </h4>

          <div class="flex items-center justify-between">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-gray-900 dark:text-white">
                {{ t('chart_settings_avg7') }}
              </div>
              <div class="text-xs text-muted">{{ t('chart_settings_avg7_hint') }}</div>
            </div>
            <USwitch v-model="settings.show7dAvg" />
          </div>

          <div class="flex items-center justify-between">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-gray-900 dark:text-white">
                {{ t('chart_settings_avg30') }}
              </div>
              <div class="text-xs text-muted">{{ t('chart_settings_avg30_hint') }}</div>
            </div>
            <USwitch v-model="settings.show30dAvg" />
          </div>

          <div class="flex items-center justify-between">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-gray-900 dark:text-white">
                {{ t('chart_settings_std_dev') }}
              </div>
              <div class="text-xs text-muted">{{ t('chart_settings_std_dev_hint') }}</div>
            </div>
            <USwitch v-model="settings.showStdDev" />
          </div>

          <div class="flex items-center justify-between">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-gray-900 dark:text-white">
                {{ t('chart_settings_median') }}
              </div>
              <div class="text-xs text-muted">{{ t('chart_settings_median_hint') }}</div>
            </div>
            <USwitch v-model="settings.showMedian" />
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-end gap-3 w-full">
        <UButton
          color="primary"
          @click="
            () => {
              isOpen = false
            }
          "
        >
          {{ t('chart_settings_done') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { useDebounceFn } from '@vueuse/core'

  const { t } = useTranslate('workout')

  const props = withDefaults(
    defineProps<{
      metricKey: string
      title: string
      groupKey: string // e.g. 'fitnessCharts', 'workoutCharts', etc.
      unit?: string
      max?: number
      step?: number
      showOverlays?: boolean
      showTargetOption?: boolean
      showFreshnessBandsOption?: boolean
      showEstimatedFtpOption?: boolean
      showWellnessEventsOption?: boolean
      defaultType?: 'line' | 'bar'
    }>(),
    {
      unit: '',
      max: 100,
      step: 1,
      showOverlays: true,
      showTargetOption: true,
      showFreshnessBandsOption: false,
      showEstimatedFtpOption: false,
      showWellnessEventsOption: false,
      defaultType: 'line'
    }
  )

  const isOpen = defineModel<boolean>('open', { default: false })
  const userStore = useUserStore()

  // Default structure for a single chart's settings
  const defaultSettings = {
    type: props.defaultType,
    smooth: true,
    showPoints: false,
    showLabels: false,
    showFreshnessBands: true,
    showEstimatedFtp: true,
    showWellnessEvents: true,
    showDailyCheckins: true,
    opacity: 0.5,
    yScale: 'dynamic',
    yMin: 0,
    show7dAvg: false,
    show30dAvg: false,
    showStdDev: false,
    showMedian: false,
    showTarget: false,
    targetValue: undefined
  }

  // Local state for the specific metric's settings
  const settings = ref({
    ...defaultSettings,
    ...(userStore.user?.dashboardSettings?.[props.groupKey]?.[props.metricKey] || {})
  })

  // Sync with store when modal opens
  watch(
    () => isOpen.value,
    (open) => {
      if (open) {
        settings.value = {
          ...defaultSettings,
          ...(userStore.user?.dashboardSettings?.[props.groupKey]?.[props.metricKey] || {})
        }
      }
    }
  )

  // Auto-save changes
  const saveSettings = useDebounceFn(async () => {
    const currentGroupSettings = userStore.user?.dashboardSettings?.[props.groupKey] || {}
    const currentDashboardSettings = userStore.user?.dashboardSettings || {}

    await userStore.updateDashboardSettings({
      ...currentDashboardSettings,
      [props.groupKey]: {
        ...currentGroupSettings,
        [props.metricKey]: {
          ...currentGroupSettings[props.metricKey],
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

  const chartTypeOptions = computed(() => [
    { label: t.value('chart_settings_line'), value: 'line' },
    { label: t.value('chart_settings_bar'), value: 'bar' }
  ])
</script>
