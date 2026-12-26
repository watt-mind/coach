<template>
  <UCard>
    <template #header>
      <div class="flex items-center gap-2">
        <UIcon name="i-ph-flow-arrow-bold" class="w-5 h-5 text-primary" />
        <h2 class="text-lg font-semibold text-highlighted">{{ t('automation_header') }}</h2>
      </div>
    </template>

    <div class="space-y-4">
      <!-- Auto-Analyze Readiness (Supporter+) -->
      <div class="flex items-start justify-between">
        <div class="flex-1">
          <USwitch
            :model-value="canUseTier('SUPPORTER') && localSettings.aiAutoAnalyzeReadiness"
            :label="t('automation_readiness_label')"
            :description="t('automation_readiness_desc')"
            :disabled="!canUseTier('SUPPORTER')"
            @update:model-value="localSettings.aiAutoAnalyzeReadiness = $event"
          />
        </div>
        <div v-if="!canUseTier('SUPPORTER')" class="flex items-center gap-2">
          <UBadge color="primary" variant="subtle" size="xs">{{
            t('billing_tier_supporter')
          }}</UBadge>
          <UButton
            :aria-label="$t({ key: 'a11y_locked', ns: 'common' })"
            icon="i-ph-lock-simple-bold"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="
              () => {
                upgradeModal.show({
                  featureTitle: t('automation_readiness_label'),
                  featureDescription: t('automation_readiness_upgrade_desc'),
                  recommendedTier: 'supporter'
                })
              }
            "
          />
        </div>
      </div>

      <!-- Auto-Analyze Workouts (Supporter+) -->
      <div class="flex items-start justify-between">
        <div class="flex-1">
          <USwitch
            :model-value="canUseTier('SUPPORTER') && localSettings.aiAutoAnalyzeWorkouts"
            :label="t('automation_workouts_label')"
            :description="t('automation_workouts_desc')"
            :disabled="!canUseTier('SUPPORTER')"
            @update:model-value="localSettings.aiAutoAnalyzeWorkouts = $event"
          />
        </div>
        <div v-if="!canUseTier('SUPPORTER')" class="flex items-center gap-2">
          <UBadge color="primary" variant="subtle" size="xs">{{
            t('billing_tier_supporter')
          }}</UBadge>
          <UButton
            :aria-label="$t({ key: 'a11y_locked', ns: 'common' })"
            icon="i-ph-lock-simple-bold"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="
              () => {
                upgradeModal.show({
                  featureTitle: t('automation_workouts_label'),
                  featureDescription: t('automation_workouts_upgrade_desc'),
                  recommendedTier: 'supporter'
                })
              }
            "
          />
        </div>
      </div>

      <!-- Auto-Analyze Nutrition (Supporter+) -->
      <div class="flex items-start justify-between">
        <div class="flex-1">
          <USwitch
            :model-value="canUseTier('SUPPORTER') && localSettings.aiAutoAnalyzeNutrition"
            :label="t('automation_nutrition_label')"
            :description="t('automation_nutrition_desc')"
            :disabled="!canUseTier('SUPPORTER')"
            @update:model-value="localSettings.aiAutoAnalyzeNutrition = $event"
          />
        </div>
        <div v-if="!canUseTier('SUPPORTER')" class="flex items-center gap-2">
          <UBadge color="primary" variant="subtle" size="xs">{{
            t('billing_tier_supporter')
          }}</UBadge>
          <UButton
            :aria-label="$t({ key: 'a11y_locked', ns: 'common' })"
            icon="i-ph-lock-simple-bold"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="
              () => {
                upgradeModal.show({
                  featureTitle: t('automation_nutrition_label'),
                  featureDescription: t('automation_nutrition_upgrade_desc'),
                  recommendedTier: 'supporter'
                })
              }
            "
          />
        </div>
      </div>

      <!-- Weekly summary (Supporter+) -->
      <div class="flex items-start justify-between">
        <div class="flex-1">
          <USwitch
            :model-value="canUseTier('SUPPORTER') && localSettings.aiWeeklySummaryEnabled"
            :label="t('automation_weekly_label')"
            :description="t('automation_weekly_desc')"
            :disabled="!canUseTier('SUPPORTER')"
            @update:model-value="localSettings.aiWeeklySummaryEnabled = $event"
          />
        </div>
        <div v-if="!canUseTier('SUPPORTER')" class="flex items-center gap-2">
          <UBadge color="primary" variant="subtle" size="xs">{{
            t('billing_tier_supporter')
          }}</UBadge>
          <UButton
            :aria-label="$t({ key: 'a11y_locked', ns: 'common' })"
            icon="i-ph-lock-simple-bold"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="
              () => {
                upgradeModal.show({
                  featureTitle: t('automation_weekly_label'),
                  featureDescription: t('automation_weekly_upgrade_desc'),
                  recommendedTier: 'supporter'
                })
              }
            "
          />
        </div>
      </div>

      <!-- Coach alerts (Pro) -->
      <div class="flex items-start justify-between">
        <div class="flex-1">
          <USwitch
            :model-value="canUseTier('PRO') && localSettings.aiProactivityEnabled"
            :label="t('automation_proactive_label')"
            :description="t('automation_proactive_desc')"
            :disabled="!canUseTier('PRO')"
            @update:model-value="localSettings.aiProactivityEnabled = $event"
          />
        </div>
        <div v-if="!canUseTier('PRO')" class="flex items-center gap-2">
          <UBadge color="primary" variant="subtle" size="xs">{{ t('billing_tier_pro') }}</UBadge>
          <UButton
            :aria-label="$t({ key: 'a11y_locked', ns: 'common' })"
            icon="i-ph-lock-simple-bold"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="
              () => {
                upgradeModal.show({
                  featureTitle: t('automation_proactive_label'),
                  featureDescription: t('automation_proactive_upgrade_desc'),
                  recommendedTier: 'pro'
                })
              }
            "
          />
        </div>
      </div>

      <USeparator class="my-2" />

      <div class="space-y-1">
        <h3 class="text-base font-semibold text-highlighted">
          {{ t('automation_tools_header') }}
        </h3>
      </div>

      <USwitch
        v-model="localSettings.aiRequireToolApproval"
        :label="t('automation_tool_approval_label')"
        :description="t('automation_tool_approval_desc')"
        @update:model-value="handleChange"
      />

      <!-- Save Button -->
      <div class="flex justify-end pt-4">
        <UButton
          :loading="saving"
          @click="
            () => {
              void saveSettings()
            }
          "
        >
          {{ t('settings_save_changes') }}
        </UButton>
      </div>
    </div>
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('settings')

  const props = defineProps<{
    forceUnlocked?: boolean
    settings: {
      aiAutoAnalyzeWorkouts: boolean
      aiAutoAnalyzeNutrition: boolean
      aiAutoAnalyzeReadiness: boolean
      aiProactivityEnabled: boolean
      aiWeeklySummaryEnabled: boolean
      aiConversationalEngagement: boolean
      aiDeepAnalysisEnabled: boolean
      aiRequireToolApproval: boolean
      [key: string]: any // Allow other props to pass through without type error if mixed
    }
  }>()

  const emit = defineEmits<{
    save: [settings: typeof props.settings]
  }>()

  const localSettings = ref({ ...props.settings })
  const saving = ref(false)
  const userStore = useUserStore()
  const upgradeModal = useUpgradeModal()

  function canUseTier(tier: 'SUPPORTER' | 'PRO') {
    if (props.forceUnlocked) return true
    return userStore.hasMinimumTier(tier)
  }

  function handleChange() {
    // Auto-save on change (optional)
  }

  async function saveSettings() {
    saving.value = true
    try {
      emit('save', { ...localSettings.value })
    } finally {
      saving.value = false
    }
  }

  // Watch for prop changes to update local state
  watch(
    () => props.settings,
    (newSettings) => {
      // Only update if changed to avoid overwriting local edits while typing?
      // For switches it's fine.
      localSettings.value = { ...localSettings.value, ...newSettings }
    },
    { deep: true }
  )
</script>
