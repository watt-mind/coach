<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { canShowDifference } from '~/utils/analytics-series-units'

  const { t } = useTranslate('analytics')
  const props = defineProps<{
    modelValue: boolean
    config: any
  }>()

  const emit = defineEmits(['update:modelValue', 'update:config'])

  const isOpen = computed({
    get: () => props.modelValue,
    set: (val) => emit('update:modelValue', val)
  })

  function buildSettings(settings?: Record<string, any>) {
    return {
      smooth: true,
      yScale: 'dynamic',
      yMin: 0,
      showPoints: false,
      showDelta: false,
      showRegression: false,
      opacity: 0.4,
      ...(settings || {})
    }
  }

  function settingsEqual(a: Record<string, any>, b: Record<string, any>) {
    return JSON.stringify(a) === JSON.stringify(b)
  }

  const canSubtract = computed(() => canShowDifference(props.config))

  const visualType = computed({
    get: () => props.config.visualType,
    set: (value) => {
      if (value === props.config.visualType) return
      emit('update:config', {
        ...props.config,
        visualType: value
      })
    }
  })

  const settings = ref(buildSettings(props.config.settings))
  const syncingFromProps = ref(false)

  watch(
    () => props.config.settings,
    (newSettings) => {
      const normalized = buildSettings(newSettings)
      if (settingsEqual(settings.value, normalized)) return
      syncingFromProps.value = true
      settings.value = normalized
      nextTick(() => {
        syncingFromProps.value = false
      })
    },
    { deep: true }
  )

  watch(
    settings,
    (newSettings) => {
      if (syncingFromProps.value) return
      if (settingsEqual(buildSettings(props.config.settings), newSettings)) return
      emit('update:config', {
        ...props.config,
        settings: { ...newSettings }
      })
    },
    { deep: true }
  )

  const chartTypeOptions = computed(() => [
    { label: t.value('line_chart'), value: 'line' },
    { label: t.value('bar_chart'), value: 'bar' },
    { label: t.value('stacked_bar'), value: 'stackedBar' }
  ])
</script>

<template>
  <UModal v-model:open="isOpen" :title="t('settings_title')">
    <template #body>
      <div class="space-y-6">
        <!-- Visuals -->
        <div class="space-y-4">
          <h3 class="text-sm font-semibold text-highlighted">
            {{ t('settings_visuals') }}
          </h3>

          <div class="flex items-center justify-between">
            <div class="text-sm font-medium">{{ t('chart_type') }}</div>
            <USelect
              v-model="visualType"
              :aria-label="t('chart_type')"
              :items="chartTypeOptions"
              size="sm"
              class="w-36"
              color="neutral"
              variant="outline"
            />
          </div>

          <div v-if="visualType === 'line'" class="flex items-center justify-between">
            <div class="text-sm font-medium">{{ t('settings_smoothing') }}</div>
            <USwitch v-model="settings.smooth" :aria-label="t('settings_smoothing')" />
          </div>

          <div class="flex items-center justify-between">
            <div class="text-sm font-medium">{{ t('settings_show_points') }}</div>
            <USwitch v-model="settings.showPoints" :aria-label="t('settings_show_points')" />
          </div>

          <div class="space-y-2">
            <div class="flex items-center justify-between">
              <div class="text-sm font-medium">{{ t('settings_fill_opacity') }}</div>
              <span class="text-xs font-semibold text-muted tabular-nums"
                >{{ Math.round(settings.opacity * 100) }}%</span
              >
            </div>
            <USlider
              v-model="settings.opacity"
              :aria-label="t('settings_fill_opacity')"
              :min="0"
              :max="1"
              :step="0.1"
              size="sm"
            />
          </div>
        </div>

        <!-- Scaling -->
        <div class="border-t border-default pt-6 space-y-4">
          <h3 class="text-sm font-semibold text-highlighted">
            {{ t('settings_scaling') }}
          </h3>

          <div class="flex items-center justify-between">
            <div class="text-sm font-medium">{{ t('settings_y_scaling') }}</div>
            <USelect
              v-model="settings.yScale"
              :aria-label="t('settings_y_scaling')"
              :items="[
                { label: t('settings_y_dynamic'), value: 'dynamic' },
                { label: t('settings_y_fixed'), value: 'fixed' }
              ]"
              size="sm"
              class="w-40"
              color="neutral"
              variant="outline"
            />
          </div>

          <div v-if="settings.yScale === 'fixed'" class="space-y-2">
            <div class="flex items-center justify-between">
              <div class="text-sm font-medium text-highlighted">
                {{ t('settings_axis_minimum') }}
              </div>
              <UInput
                v-model.number="settings.yMin"
                :aria-label="t('settings_axis_minimum')"
                type="number"
                size="sm"
                class="w-24"
              />
            </div>
          </div>
        </div>

        <!-- Advanced Analysis -->
        <div class="border-t border-default pt-6 space-y-4">
          <h3 class="text-sm font-semibold text-highlighted">
            {{ t('settings_advanced_analysis') }}
          </h3>

          <div class="flex items-center justify-between">
            <div class="space-y-0.5">
              <div class="text-sm font-medium">{{ t('settings_delta') }}</div>
              <div class="text-2xs text-muted leading-tight">
                {{ t(canSubtract ? 'settings_delta_hint' : 'settings_delta_unavailable') }}
              </div>
            </div>
            <USwitch
              :model-value="canSubtract && settings.showDelta"
              :disabled="!canSubtract"
              :aria-label="t('settings_delta')"
              @update:model-value="settings.showDelta = $event"
            />
          </div>

          <div class="flex items-center justify-between">
            <div class="space-y-0.5">
              <div class="text-sm font-medium">{{ t('settings_trend') }}</div>
              <div class="text-2xs text-muted leading-tight">
                {{ t('settings_trend_hint') }}
              </div>
            </div>
            <USwitch v-model="settings.showRegression" :aria-label="t('settings_trend')" />
          </div>
        </div>
      </div>
    </template>
  </UModal>
</template>
