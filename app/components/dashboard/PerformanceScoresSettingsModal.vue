<template>
  <UModal
    v-model:open="isOpen"
    :title="t('performance_scores_settings_title')"
    :description="t('performance_scores_settings_description')"
  >
    <template #content>
      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="text-base font-semibold text-highlighted">
              {{ t('performance_scores_settings_heading') }}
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
          <div class="space-y-4">
            <h4 class="text-sm font-semibold text-highlighted">
              {{ t('performance_scores_settings_general') }}
            </h4>
            <div class="flex items-center justify-between">
              <div class="space-y-0.5">
                <div class="text-sm font-medium text-highlighted">
                  {{ t('performance_scores_settings_show_trends') }}
                </div>
                <div class="text-xs text-muted">
                  {{ t('performance_scores_settings_show_trends_help') }}
                </div>
              </div>
              <USwitch
                v-model="settings.showTrends"
                :aria-label="t('performance_scores_settings_show_trends')"
              />
            </div>
          </div>

          <div class="border-t border-default" />

          <div class="space-y-4">
            <h4 class="text-sm font-semibold text-highlighted">
              {{ t('performance_scores_settings_visible') }}
            </h4>

            <div
              v-for="option in scoreOptions"
              :key="option.key"
              class="flex items-center justify-between"
            >
              <div class="text-sm font-medium text-highlighted">
                {{ option.label }}
              </div>
              <USwitch v-model="settings.visibleScores[option.key]" :aria-label="option.label" />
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
              {{ t('athlete_profile_reset_defaults') }}
            </UButton>
            <UButton
              color="primary"
              @click="
                () => {
                  isOpen = false
                }
              "
            >
              {{ t('athlete_profile_done') }}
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

  const { t } = useTranslate('dashboard')

  const isOpen = defineModel<boolean>('open', { default: false })
  const userStore = useUserStore()
  const nutritionEnabled = computed(
    () =>
      userStore.profile?.nutritionTrackingEnabled !== false &&
      userStore.user?.nutritionTrackingEnabled !== false
  )

  const defaultSettings = {
    showTrends: true,
    visibleScores: {
      currentFitness: true,
      recoveryCapacity: true,
      nutritionCompliance: true,
      trainingConsistency: true,
      ctl: false,
      atl: false,
      tsb: false,
      avgTss: false
    }
  }

  // Local state for the form, initialized from store
  const settings = ref(
    JSON.parse(
      JSON.stringify(userStore.user?.dashboardSettings?.performanceScores || defaultSettings)
    )
  )

  // Update local state when modal opens or user store changes
  watch(
    () => isOpen.value,
    (open) => {
      if (open) {
        settings.value = JSON.parse(
          JSON.stringify(userStore.user?.dashboardSettings?.performanceScores || defaultSettings)
        )
      }
    }
  )

  // Auto-save changes
  const saveSettings = useDebounceFn(async () => {
    // Merge with existing dashboard settings to avoid overwriting other widgets
    const currentDashboardSettings = userStore.user?.dashboardSettings || {}

    await userStore.updateDashboardSettings({
      ...currentDashboardSettings,
      performanceScores: settings.value
    })
  }, 500)

  watch(
    settings,
    () => {
      saveSettings()
    },
    { deep: true }
  )

  const baseScoreOptions = computed(
    () =>
      [
        { key: 'currentFitness', label: t.value('score_label_fitness') },
        { key: 'recoveryCapacity', label: t.value('score_label_recovery') },
        { key: 'nutritionCompliance', label: t.value('score_label_nutrition') },
        { key: 'trainingConsistency', label: t.value('performance_scores_settings_consistency') },
        { key: 'ctl', label: t.value('score_label_ctl') },
        { key: 'atl', label: t.value('score_label_atl') },
        { key: 'tsb', label: t.value('score_label_tsb') },
        { key: 'avgTss', label: t.value('score_label_avg_tss') }
      ] as const
  )

  const scoreOptions = computed(() => {
    return baseScoreOptions.value.filter((option) =>
      option.key === 'nutritionCompliance' ? nutritionEnabled.value : true
    )
  })

  function resetDefaults() {
    settings.value = JSON.parse(JSON.stringify(defaultSettings))
  }
</script>
