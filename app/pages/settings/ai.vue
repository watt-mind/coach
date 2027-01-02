<template>
  <div class="space-y-6">
    <header>
      <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
        {{ t('ai_coach_header') }}
      </h1>
      <p class="text-sm text-muted">
        {{ t('ai_coach_description') }}
      </p>
    </header>

    <UCard
      v-if="showUpgradeBanner && !hasSuccessBypass && !userStore.hasMinimumTier('SUPPORTER')"
      :ui="profileSettingsCardUi"
      class="mb-6"
    >
      <div class="flex items-start gap-4">
        <UIcon name="i-ph-sparkle-bold" class="w-10 h-10 text-primary shrink-0 mt-1" />
        <div class="flex-1 flex justify-between items-start">
          <div>
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('upgrade_banner_title') }}
            </h2>
            <p class="mt-1 text-sm text-muted font-medium">
              {{ t('upgrade_banner_desc') }}
            </p>
            <div class="mt-3">
              <UButton
                to="/settings/billing"
                color="primary"
                size="sm"
                :label="t('upgrade_banner_button')"
                icon="i-ph-arrow-right-bold"
                trailing
              />
            </div>
          </div>
          <UButton
            :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
            icon="i-ph-x-bold"
            color="neutral"
            variant="ghost"
            size="sm"
            @click="
              () => {
                showUpgradeBanner = false
              }
            "
          />
        </div>
      </div>
    </UCard>

    <UAlert
      v-if="aiConsent?.granted === false && !coachingStore.isCoachingMode"
      color="warning"
      variant="subtle"
      icon="i-ph-shield-warning-bold"
      :title="t('ai_consent_withdrawn_title')"
      :description="t('ai_consent_withdrawn_desc')"
      :actions="[
        {
          label: t('ai_consent_allow_again'),
          color: 'warning',
          loading: allowingAi,
          onClick: () => {
            void allowAi()
          }
        }
      ]"
    />

    <!-- Settings first, then what was used of them. -->
    <UAlert
      v-if="!aiSettings && !pendingSettings"
      :title="$t({ key: 'error_page_failed_title', ns: 'common' })"
      icon="i-ph-warning-bold"
      color="error"
      variant="soft"
      :actions="[
        {
          label: $t({ key: 'retry', ns: 'common' }),
          color: 'neutral',
          variant: 'outline',
          onClick: () => {
            void refreshSettings()
          }
        }
      ]"
    />
    <div v-else-if="!aiSettings" class="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
      <USkeleton v-for="i in 2" :key="i" class="h-96 w-full rounded-xl" />
    </div>
    <!-- One save at a time, and nothing changes under it: each sends what differs from what is stored. -->
    <fieldset
      v-else
      :disabled="savingSettings"
      class="grid grid-cols-1 items-start gap-6 lg:grid-cols-2"
    >
      <div class="flex min-w-0 flex-col gap-6">
        <SettingsAiCoachSettings
          :settings="aiSettings as any"
          :force-unlocked="hasSuccessBypass"
          :saving="savingSettings"
          @save="saveAiSettings"
        />
        <SettingsAiIdentitySettings
          :settings="aiSettings"
          :saving="savingSettings"
          @save="saveAiSettings"
        />
      </div>

      <SettingsAiAutomationSettings
        :settings="aiSettings as any"
        :force-unlocked="hasSuccessBypass"
        :saving="savingSettings"
        @save="saveAiSettings"
      />
    </fieldset>

    <SettingsAiQuotas />
    <SettingsAiUsageCharts />
    <SettingsAiUsageHistory />
  </div>
</template>

<script setup lang="ts">
  import { useLocalStorage } from '@vueuse/core'
  import { useTranslate } from '@tolgee/vue'
  import { profileSettingsCardUi } from '~/utils/mobile-surface-ui'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('settings')
  const toast = useToast()
  const route = useRoute()

  definePageMeta({
    middleware: 'auth'
  })

  useHead(
    computed(() => ({
      title: t.value('ai_coach_header'),
      meta: [
        {
          name: 'description',
          content: t.value('ai_coach_description')
        }
      ]
    }))
  )

  const userStore = useUserStore()
  const coachingStore = useCoachingStore()
  const showUpgradeBanner = useLocalStorage('ai-settings-upgrade-banner', true)
  const hasSuccessBypass = computed(() => route.query.success === 'true')
  const { updateCachedVoiceSettings } = useChatVoiceSettings()

  const fetchPage = usePageFetch()
  const {
    data: aiSettings,
    pending: pendingSettings,
    refresh: refreshSettings
  } = await usePageData<any>('settings-ai', () => fetchPage('/api/settings/ai'))

  // The mobile app asks for this permission and lets the athlete withdraw it.
  const { data: aiConsent } = await usePageData<any>('ai-consent', () =>
    fetchPage('/api/user/ai-consent')
  )
  const allowingAi = ref(false)

  async function allowAi() {
    if (!aiConsent.value?.version) return
    allowingAi.value = true
    try {
      aiConsent.value = await $fetch('/api/user/ai-consent', {
        method: 'PUT',
        body: { granted: true, version: aiConsent.value.version }
      })
      toast.add({ title: t.value('ai_consent_allowed_toast'), color: 'success' })
    } catch (error: any) {
      toast.add({
        title: t.value('toast_save_failed_title'),
        description: serverError(error) || t.value('toast_ai_save_failed_desc'),
        color: 'error'
      })
    } finally {
      allowingAi.value = false
    }
  }

  const savingSettings = ref(false)

  async function saveAiSettings(settings: any) {
    if (savingSettings.value) return
    savingSettings.value = true
    try {
      await $fetch<any, string & {}>('/api/settings/ai', {
        method: 'POST',
        body: settings
      })

      // The sidebar and the nutrition pages go by the store
      if (settings?.nutritionTrackingEnabled !== undefined) {
        for (const holder of [userStore.user, userStore.profile]) {
          if (holder) holder.nutritionTrackingEnabled = settings.nutritionTrackingEnabled
        }
      }

      updateCachedVoiceSettings({
        ...(settings?.aiTtsStyle !== undefined ? { aiTtsStyle: settings.aiTtsStyle } : {}),
        ...(settings?.aiTtsVoiceName !== undefined
          ? { aiTtsVoiceName: settings.aiTtsVoiceName }
          : {}),
        ...(settings?.aiTtsSpeed !== undefined ? { aiTtsSpeed: settings.aiTtsSpeed } : {}),
        ...(settings?.aiTtsAutoReadMessages !== undefined
          ? { aiTtsAutoReadMessages: settings.aiTtsAutoReadMessages }
          : {})
      })

      toast.add({
        title: t.value('toast_settings_saved_title'),
        description: t.value('toast_settings_saved_desc'),
        color: 'success'
      })

      // Refresh settings to ensure they're in sync
      await refreshSettings()
    } catch (error: any) {
      toast.add({
        title: t.value('toast_save_failed_title'),
        description: serverError(error) || t.value('toast_ai_save_failed_desc'),
        color: 'error'
      })
    } finally {
      savingSettings.value = false
    }
  }
</script>
