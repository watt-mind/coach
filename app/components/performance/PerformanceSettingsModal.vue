<template>
  <UModal
    v-model:open="isOpen"
    :title="t('settings_modal_title')"
    :description="t('settings_modal_desc')"
  >
    <template #body>
      <div class="divide-y divide-default">
        <div
          v-for="section in sectionOptions"
          :key="section.key"
          class="flex items-center justify-between gap-4 py-3"
        >
          <div class="text-sm font-medium text-highlighted">
            {{ section.label }}
          </div>
          <USwitch v-model="settings[section.key].visible" :aria-label="section.label" />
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
        {{ t('settings_modal_reset') }}
      </UButton>
      <UButton
        color="primary"
        @click="
          () => {
            isOpen = false
          }
        "
      >
        {{ t('settings_modal_done') }}
      </UButton>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { useDebounceFn } from '@vueuse/core'

  const { t } = useTranslate('performance')

  const isOpen = defineModel<boolean>('open', { default: false })
  const userStore = useUserStore()

  const defaultSettings = computed(() => ({
    highlights: { visible: true },
    athleteProfile: { visible: true },
    records: { visible: true },
    pmc: { visible: true },
    powerCurve: { visible: userStore.usesPower },
    paceCurve: { visible: true },
    efficiency: { visible: true },
    ftp: { visible: userStore.usesPower },
    distribution: { visible: true },
    workoutScores: { visible: true },
    nutritionScores: { visible: true }
  }))

  const settings = ref(
    Object.keys(defaultSettings.value).reduce((acc, key) => {
      acc[key] = {
        ...defaultSettings.value[key as keyof typeof defaultSettings.value],
        ...(userStore.user?.dashboardSettings?.performanceSections?.[key] || {})
      }
      return acc
    }, {} as any)
  )

  // Filling the form is no change to save, so only what differs from it is sent
  let saved = JSON.stringify(settings.value)

  watch(
    () => isOpen.value,
    (open) => {
      if (open) {
        settings.value = Object.keys(defaultSettings.value).reduce((acc, key) => {
          acc[key] = {
            ...defaultSettings.value[key as keyof typeof defaultSettings.value],
            ...(userStore.user?.dashboardSettings?.performanceSections?.[key] || {})
          }
          return acc
        }, {} as any)
        saved = JSON.stringify(settings.value)
      }
    }
  )

  const saveSettings = useDebounceFn(async () => {
    const current = JSON.stringify(settings.value)
    if (current === saved) return
    saved = current
    await userStore.updateDashboardSettings({
      performanceSections: settings.value
    })
  }, 500)

  watch(
    settings,
    () => {
      saveSettings()
    },
    { deep: true }
  )

  const sectionOptions = computed(() => [
    { key: 'highlights' as const, label: t.value('settings_modal_highlights') },
    { key: 'athleteProfile' as const, label: t.value('settings_modal_athlete_profile') },
    { key: 'records' as const, label: t.value('settings_modal_records') },
    { key: 'pmc' as const, label: t.value('settings_modal_pmc') },
    { key: 'powerCurve' as const, label: t.value('power_curve_heading') },
    { key: 'paceCurve' as const, label: t.value('pace_curve_heading') },
    { key: 'efficiency' as const, label: t.value('settings_modal_efficiency') },
    { key: 'ftp' as const, label: t.value('settings_modal_ftp') },
    { key: 'distribution' as const, label: t.value('settings_modal_distribution') },
    { key: 'workoutScores' as const, label: t.value('settings_modal_workout_scores') },
    { key: 'nutritionScores' as const, label: t.value('settings_modal_nutrition_scores') }
  ])

  function resetDefaults() {
    settings.value = JSON.parse(JSON.stringify(defaultSettings.value))
  }
</script>
