<template>
  <UModal
    v-model:open="isOpen"
    :title="t('settings_title')"
    :description="t('settings_description')"
  >
    <template #content>
      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="text-base font-semibold leading-6 text-gray-900 dark:text-white">
              {{ t('settings_heading') }}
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
          <p class="text-xs text-gray-500 dark:text-gray-400">
            {{ t('settings_help') }}
          </p>
          <UFormField
            :label="t('settings_load_display')"
            :description="t('settings_load_display_help')"
          >
            <USelect v-model="trainingLoadDisplayMode" :items="trainingLoadDisplayOptions" />
          </UFormField>
          <div class="space-y-4">
            <div
              v-for="chart in chartOptions"
              :key="chart.key"
              class="flex items-center justify-between"
            >
              <div class="text-sm font-medium text-gray-900 dark:text-white">
                {{ chart.label }}
              </div>
              <USwitch v-model="settings[chart.key].visible" />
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
              {{ t('settings_reset') }}
            </UButton>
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
    hrvRhrDual: { type: 'line', visible: true },
    recovery: { type: 'line', visible: true },
    readinessEstimate: { type: 'line', visible: true },
    sleep: { type: 'bar', visible: true },
    hrv: { type: 'line', visible: true },
    restingHr: { type: 'line', visible: true },
    weight: { type: 'line', visible: true },
    bp: { type: 'line', visible: true }
  }

  // Local state for the form, initialized from store with defaults for each key
  const settings = ref(
    Object.keys(defaultSettings).reduce((acc, key) => {
      acc[key] = {
        ...defaultSettings[key as keyof typeof defaultSettings],
        ...(userStore.user?.dashboardSettings?.fitnessCharts?.[key] || {})
      }
      return acc
    }, {} as any)
  )
  const defaultTrainingLoadDisplayMode = 'adjusted'
  const trainingLoadDisplayMode = ref<'adjusted' | 'intervals'>(
    (userStore.user?.dashboardSettings?.trainingLoad?.displayMode as 'adjusted' | 'intervals') ||
      defaultTrainingLoadDisplayMode
  )

  // Update local state when modal opens or user store changes
  watch(
    () => isOpen.value,
    (open) => {
      if (open) {
        settings.value = Object.keys(defaultSettings).reduce((acc, key) => {
          acc[key] = {
            ...defaultSettings[key as keyof typeof defaultSettings],
            ...(userStore.user?.dashboardSettings?.fitnessCharts?.[key] || {})
          }
          return acc
        }, {} as any)
        trainingLoadDisplayMode.value =
          (userStore.user?.dashboardSettings?.trainingLoad?.displayMode as
            'adjusted' | 'intervals') || defaultTrainingLoadDisplayMode
      }
    }
  )

  // Auto-save changes
  const saveSettings = useDebounceFn(async () => {
    const currentDashboardSettings = userStore.user?.dashboardSettings || {}

    await userStore.updateDashboardSettings({
      ...currentDashboardSettings,
      fitnessCharts: settings.value,
      trainingLoad: {
        ...(currentDashboardSettings.trainingLoad || {}),
        displayMode: trainingLoadDisplayMode.value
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
  watch(trainingLoadDisplayMode, () => {
    saveSettings()
  })

  const chartOptions = computed(
    () =>
      [
        { key: 'hrvRhrDual', label: t.value('hrv_chart_title') },
        { key: 'recovery', label: t.value('chart_recovery_title') },
        { key: 'readinessEstimate', label: t.value('chart_readiness_title') },
        { key: 'sleep', label: t.value('chart_sleep_title') },
        { key: 'hrv', label: t.value('chart_hrv_title') },
        { key: 'restingHr', label: t.value('chart_rhr_title') },
        { key: 'weight', label: t.value('chart_weight_title') },
        { key: 'bp', label: t.value('chart_bp_title') }
      ] as const
  )
  const trainingLoadDisplayOptions = computed(() => [
    { label: t.value('settings_load_adjusted'), value: 'adjusted' },
    { label: t.value('settings_load_exact'), value: 'intervals' }
  ])

  function resetDefaults() {
    settings.value = JSON.parse(JSON.stringify(defaultSettings))
    trainingLoadDisplayMode.value = defaultTrainingLoadDisplayMode
  }
</script>
