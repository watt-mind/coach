<template>
  <UModal v-model:open="isOpen" :title="t('chart_modal_title', { name: title })">
    <template #body>
      <div class="space-y-6">
        <!-- Common Settings -->
        <div class="space-y-4">
          <h3 class="text-sm font-semibold text-highlighted">
            {{ t('chart_modal_visuals') }}
          </h3>
          <div class="flex items-center justify-between">
            <div class="text-sm font-medium text-highlighted">
              {{ t('chart_modal_chart_type') }}
            </div>
            <USelect
              v-model="settings.type"
              :aria-label="t('chart_modal_chart_type')"
              :items="chartTypeOptions"
              size="sm"
              class="w-32"
              color="neutral"
              variant="outline"
            />
          </div>

          <div v-if="settings.type === 'line'" class="flex items-center justify-between">
            <div class="text-sm font-medium text-highlighted">
              {{ t('chart_modal_smoothing') }}
            </div>
            <USwitch v-model="settings.smooth" :aria-label="t('chart_modal_smoothing')" />
          </div>

          <div class="flex items-center justify-between">
            <div class="text-sm font-medium text-highlighted">
              {{ t('chart_modal_show_points') }}
            </div>
            <USwitch v-model="settings.showPoints" :aria-label="t('chart_modal_show_points')" />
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

          <div class="space-y-2">
            <div class="flex items-center justify-between">
              <div class="text-sm font-medium text-highlighted">
                {{ t('chart_modal_fill_opacity') }}
              </div>
              <span class="text-xs text-muted"
                >{{ Math.round((settings.opacity || 0) * 100) }}%</span
              >
            </div>
            <USlider
              :aria-label="t('chart_modal_fill_opacity')"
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
        <div class="border-t border-default pt-6 space-y-4">
          <h3 class="text-sm font-semibold text-highlighted">
            {{ t('chart_modal_scaling') }}
          </h3>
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
              color="neutral"
              variant="outline"
            />
          </div>

          <div v-if="settings.yScale === 'fixed'" class="space-y-2">
            <div class="flex items-center justify-between">
              <div class="text-sm font-medium text-highlighted">
                {{ t('chart_modal_axis_min') }}
              </div>
              <span class="text-xs font-semibold text-highlighted"
                >{{ settings.yMin || 0 }}{{ unitLabel }}</span
              >
            </div>
            <USlider
              v-model="settings.yMin"
              :aria-label="t('chart_modal_axis_min')"
              :min="0"
              :max="maxSliderValue"
              :step="sliderStep"
              size="sm"
            />
          </div>
        </div>

        <!-- Target Line -->
        <div
          v-if="['weight', 'bp', 'hrv', 'restingHr'].includes(metricKey)"
          class="border-t border-default pt-6 space-y-4"
        >
          <h3 class="text-sm font-semibold text-highlighted">
            {{ t('chart_modal_goals') }}
          </h3>
          <div class="space-y-3">
            <div class="flex items-center justify-between">
              <div class="text-sm font-medium text-highlighted">
                {{ t('chart_modal_show_target') }}
              </div>
              <USwitch v-model="settings.showTarget" :aria-label="t('chart_modal_show_target')" />
            </div>
            <div v-if="settings.showTarget" class="space-y-2">
              <div class="flex items-center gap-3">
                <UInput
                  v-model.number="settings.targetValue"
                  :aria-label="t('chart_modal_target_placeholder')"
                  type="number"
                  size="sm"
                  :placeholder="
                    metricKey === 'weight' && displayedWeightGoal
                      ? t('chart_modal_goal_placeholder', {
                          goal: `${displayedWeightGoal}${userStore.weightUnitLabel || 'kg'}`
                        })
                      : t('chart_modal_target_placeholder')
                  "
                  class="w-full"
                />
              </div>
              <p
                v-if="metricKey === 'weight' && displayedWeightGoal && !settings.targetValue"
                class="text-xs font-semibold text-highlighted"
              >
                {{
                  t('chart_modal_using_goal', {
                    goal: `${displayedWeightGoal}${userStore.weightUnitLabel || 'kg'}`
                  })
                }}
              </p>
            </div>
          </div>
        </div>

        <!-- Analysis Overlays -->
        <div class="border-t border-default pt-6 space-y-4">
          <h3 class="text-sm font-semibold text-highlighted">
            {{ t('chart_modal_overlays') }}
          </h3>

          <div
            v-if="
              ['recovery', 'readinessEstimate', 'sleep', 'hrv', 'restingHr'].includes(metricKey)
            "
            class="flex items-center justify-between"
          >
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-highlighted">
                {{ t('chart_modal_wellness_events') }}
              </div>
              <div class="text-xs text-muted">{{ t('chart_modal_wellness_events_help') }}</div>
            </div>
            <USwitch
              v-model="settings.showWellnessEvents"
              :aria-label="t('chart_modal_wellness_events')"
            />
          </div>

          <!-- Wellness Event Filters -->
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

          <div class="flex items-center justify-between">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-highlighted">
                {{ t('chart_modal_avg_7d') }}
              </div>
              <div class="text-xs text-muted">{{ t('chart_modal_avg_7d_help') }}</div>
            </div>
            <USwitch v-model="settings.show7dAvg" :aria-label="t('chart_modal_avg_7d')" />
          </div>

          <div class="flex items-center justify-between">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-highlighted">
                {{ t('chart_modal_baseline_30d') }}
              </div>
              <div class="text-xs text-muted">{{ t('chart_modal_baseline_30d_help') }}</div>
            </div>
            <USwitch v-model="settings.show30dAvg" :aria-label="t('chart_modal_baseline_30d')" />
          </div>

          <div class="flex items-center justify-between">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-highlighted">
                {{ t('chart_modal_std_dev') }}
              </div>
              <div class="text-xs text-muted">{{ t('chart_modal_std_dev_help') }}</div>
            </div>
            <USwitch v-model="settings.showStdDev" :aria-label="t('chart_modal_std_dev')" />
          </div>

          <div class="flex items-center justify-between">
            <div class="space-y-0.5">
              <div class="text-sm font-medium text-highlighted">
                {{ t('chart_modal_median') }}
              </div>
              <div class="text-xs text-muted">{{ t('chart_modal_median_help') }}</div>
            </div>
            <USwitch v-model="settings.showMedian" :aria-label="t('chart_modal_median')" />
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
          {{ t('settings_done') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { useDebounceFn } from '@vueuse/core'
  import { LBS_TO_KG } from '~/utils/metrics'
  import { inWeightUnit } from '~/utils/weight-chart-units'

  const props = defineProps<{
    metricKey: string
    title: string
    weightGoal?: any
  }>()

  const { t } = useTranslate('fitness')
  const isOpen = defineModel<boolean>('open', { default: false })
  const userStore = useUserStore()

  const displayedWeightGoal = computed(() => {
    if (!props.weightGoal?.targetValue) return null
    if (userStore.profile?.weightUnits === 'Pounds') {
      return Number((props.weightGoal.targetValue / LBS_TO_KG).toFixed(1))
    }
    return props.weightGoal.targetValue
  })

  // Default structure for a single chart's settings
  const defaultSettings = {
    type: props.metricKey === 'sleep' ? 'bar' : 'line',
    smooth: true,
    showPoints: false,
    showLabels: false,
    opacity: 0.08,
    yScale: 'dynamic',
    yMin: 0,
    showWellnessEvents: true,
    showDailyCheckins: false,
    show7dAvg: false,
    show30dAvg: false,
    showStdDev: false,
    showMedian: false,
    targetValue: undefined
  }

  // Helpers for dynamic sliders based on metric
  const unitLabel = computed(() => {
    if (props.metricKey === 'recovery') return '%'
    if (props.metricKey === 'readinessEstimate') return '%'
    if (props.metricKey === 'sleep') return 'h'
    if (props.metricKey === 'hrv') return 'ms'
    if (props.metricKey === 'restingHr') return 'bpm'
    if (props.metricKey === 'weight') return userStore.weightUnitLabel || 'kg'
    if (props.metricKey === 'bp') return 'mmHg'
    return ''
  })

  const maxSliderValue = computed(() => {
    if (props.metricKey === 'weight') return userStore.profile?.weightUnits === 'Pounds' ? 330 : 150
    if (props.metricKey === 'hrv') return 120
    if (props.metricKey === 'restingHr') return 100
    if (props.metricKey === 'sleep') return 10
    return 100
  })

  const sliderStep = computed(() => {
    if (props.metricKey === 'sleep' || props.metricKey === 'weight') return 0.5
    return 1
  })

  function storedSettings() {
    const stored = {
      ...defaultSettings,
      // The chart shows the target of a weight goal until the athlete turns it off
      showTarget: props.metricKey === 'weight' && Boolean(props.weightGoal),
      ...(userStore.user?.dashboardSettings?.fitnessCharts?.[props.metricKey] || {})
    }
    return props.metricKey === 'weight'
      ? inWeightUnit(stored, userStore.profile?.weightUnits)
      : stored
  }

  // Local state for the specific metric's settings
  const settings = ref(storedSettings())

  let savedSettings = JSON.stringify(settings.value)

  // Sync with store when modal opens
  watch(
    () => isOpen.value,
    (open) => {
      if (open) {
        settings.value = storedSettings()
        savedSettings = JSON.stringify(settings.value)
      }
    }
  )

  // Auto-save changes
  const saveSettings = useDebounceFn(async () => {
    const current = JSON.stringify(settings.value)
    if (current === savedSettings) return
    const previous = savedSettings
    const before = JSON.parse(previous)
    // Before the request, so that a change made back while it runs is saved too
    savedSettings = current

    const stored = userStore.user?.dashboardSettings?.fitnessCharts?.[props.metricKey] ?? {}

    try {
      await userStore.updateDashboardSettings({
        fitnessCharts: {
          [props.metricKey]: {
            ...stored,
            // Only what was changed: a default that is saved along would stay when the default changes
            ...Object.fromEntries(
              Object.entries(settings.value).filter(
                ([key, value]) =>
                  key === 'unit' ||
                  key in stored ||
                  JSON.stringify(value) !== JSON.stringify(before[key])
              )
            )
          }
        }
      })
    } catch (error) {
      savedSettings = previous
      throw error
    }
  }, 500)

  watch(
    settings,
    () => {
      saveSettings()
    },
    { deep: true }
  )

  const chartTypeOptions = computed(() => [
    { label: t.value('chart_modal_line'), value: 'line' },
    { label: t.value('chart_modal_bar'), value: 'bar' }
  ])
</script>
