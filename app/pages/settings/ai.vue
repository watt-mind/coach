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
    <div class="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
      <div class="flex min-w-0 flex-col gap-6">
        <SettingsAiCoachSettings
          v-if="aiSettings"
          :settings="aiSettings as any"
          :force-unlocked="hasSuccessBypass"
          @save="saveAiSettings"
        />
        <SettingsAiIdentitySettings
          v-if="aiSettings"
          :settings="aiSettings"
          @save="saveAiSettings"
        />
      </div>

      <SettingsAiAutomationSettings
        v-if="aiSettings"
        :settings="aiSettings as any"
        :force-unlocked="hasSuccessBypass"
        @save="saveAiSettings"
      />
    </div>

    <ClientOnly>
      <SettingsAiQuotas />
      <SettingsAiUsageCharts />
      <SettingsAiUsageHistory />
    </ClientOnly>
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

  // Fetch AI settings
  const { data: aiSettings, refresh: refreshSettings } = await useFetch('/api/settings/ai', {
    lazy: true,
    server: false
  })

  // The mobile app asks for this permission and lets the athlete withdraw it.
  const { data: aiConsent } = await useFetch('/api/user/ai-consent', { lazy: true, server: false })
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

  async function saveAiSettings(settings: any) {
    try {
      await $fetch<any, string & {}>('/api/settings/ai', {
        method: 'POST',
        body: settings
      })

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
    }
  }
</script>
