<template>
  <UModal
    v-model:open="isOpen"
    :title="t('settings_modal_title')"
    :description="t('settings_modal_desc')"
  >
    <template #content>
      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="text-base font-semibold leading-6 text-gray-900 dark:text-white">
              {{ t('settings_modal_heading') }}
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
          <p class="text-xs text-gray-500 dark:text-gray-400">{{ t('settings_modal_intro') }}</p>
          <div class="space-y-4">
            <div
              v-for="section in sectionOptions"
              :key="section.key"
              class="flex items-center justify-between"
            >
              <div class="text-sm font-medium text-gray-900 dark:text-white">
                {{ section.label }}
              </div>
              <USwitch v-model="settings[section.key].visible" />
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
              >{{ t('settings_modal_reset') }}</UButton
            >
            <UButton
              color="primary"
              @click="
                () => {
                  isOpen = false
                }
              "
              >{{ t('settings_modal_done') }}</UButton
            >
          </div>
        </template>
      </UCard>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { useDebounceFn } from '@vueuse/core'

  const { t } = useTranslate('performance')

  const isOpen = defineModel<boolean>('open', { default: false })
  const userStore = useUserStore()

  const defaultSettings = {
    highlights: { visible: true },
    athleteProfile: { visible: true },
    records: { visible: true },
    pmc: { visible: true },
    powerCurve: { visible: true },
    efficiency: { visible: true },
    ftp: { visible: true },
    distribution: { visible: true },
    workoutScores: { visible: true },
    nutritionScores: { visible: true }
  }

  const settings = ref(
    Object.keys(defaultSettings).reduce((acc, key) => {
      acc[key] = {
        ...defaultSettings[key as keyof typeof defaultSettings],
        ...(userStore.user?.dashboardSettings?.performanceSections?.[key] || {})
      }
      return acc
    }, {} as any)
  )

  watch(
    () => isOpen.value,
    (open) => {
      if (open) {
        settings.value = Object.keys(defaultSettings).reduce((acc, key) => {
          acc[key] = {
            ...defaultSettings[key as keyof typeof defaultSettings],
            ...(userStore.user?.dashboardSettings?.performanceSections?.[key] || {})
          }
          return acc
        }, {} as any)
      }
    }
  )

  const saveSettings = useDebounceFn(async () => {
    const currentDashboardSettings = userStore.user?.dashboardSettings || {}
    await userStore.updateDashboardSettings({
      ...currentDashboardSettings,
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
    { key: 'efficiency' as const, label: t.value('settings_modal_efficiency') },
    { key: 'ftp' as const, label: t.value('settings_modal_ftp') },
    { key: 'distribution' as const, label: t.value('settings_modal_distribution') },
    { key: 'workoutScores' as const, label: t.value('settings_modal_workout_scores') },
    { key: 'nutritionScores' as const, label: t.value('settings_modal_nutrition_scores') }
  ])

  function resetDefaults() {
    settings.value = JSON.parse(JSON.stringify(defaultSettings))
  }
</script>
