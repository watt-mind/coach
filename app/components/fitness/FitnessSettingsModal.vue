<template>
  <UModal
    v-model:open="isOpen"
    :title="t('settings_title')"
    :description="t('settings_description')"
  >
    <template #body>
      <div class="space-y-6">
        <UFormField
          :label="t('settings_load_display')"
          :description="t('settings_load_display_help')"
        >
          <USelect v-model="trainingLoadDisplayMode" :items="trainingLoadDisplayOptions" />
        </UFormField>
        <div class="divide-y divide-default">
          <p class="pb-3 text-xs text-muted">
            {{ t('settings_help') }}
          </p>
          <div
            v-for="chart in chartOptions"
            :key="chart.key"
            class="flex items-center justify-between gap-4 py-3"
          >
            <div class="text-sm font-medium text-highlighted">
              {{ chart.label }}
            </div>
            <USwitch v-model="settings[chart.key].visible" :aria-label="chart.label" />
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

  // What is stored, so that filling in the form does not count as a change
  const snapshot = () => ({
    charts: JSON.parse(JSON.stringify(settings.value)) as Record<string, any>,
    displayMode: trainingLoadDisplayMode.value
  })
  let saved = snapshot()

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
        saved = snapshot()
      }
    }
  )

  // Auto-save changes
  const saveSettings = useDebounceFn(async () => {
    const current = snapshot()
    const changedCharts = Object.fromEntries(
      Object.entries(current.charts).filter(
        ([key, chart]) => JSON.stringify(chart) !== JSON.stringify(saved.charts[key])
      )
    )
    const update: Record<string, any> = {}
    if (Object.keys(changedCharts).length > 0) update.fitnessCharts = changedCharts
    if (current.displayMode !== saved.displayMode) {
      update.trainingLoad = {
        ...(userStore.user?.dashboardSettings?.trainingLoad || {}),
        displayMode: current.displayMode
      }
    }
    if (Object.keys(update).length === 0) return

    const previous = saved
    // Before the request, so that a change made back while it runs is saved too
    saved = current
    try {
      await userStore.updateDashboardSettings(update)
    } catch (error) {
      saved = previous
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
