<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { AI_CONSENT_FOR_GOOGLE_ONLY, AI_CONSENT_VERSION } from '#shared/ai-consent'

  /** Asks athletes whose permission names only Google, as the mobile app does after its update. */
  const ASK_AGAIN_AFTER_DAYS = 30
  const SHARED_DATA = ['workouts', 'health', 'checkins', 'meals', 'plans', 'chat'] as const

  const { t } = useTranslate('dashboard')
  const { data: session } = useAuth()
  const { consent } = useTodayAiConsent()
  const coachingStore = useCoachingStore()
  const impersonation = useCookie('auth.impersonation_meta')
  const toast = useToast()

  const saving = ref(false)
  const storageKey = computed(
    () => `ai-permission-later:${(session.value?.user as { id?: string } | undefined)?.id}`
  )

  const { isClosed: isPostponed, close: later } = useClosedNotice('ai-permission', {
    days: ASK_AGAIN_AFTER_DAYS,
    wasClosedBefore: () =>
      Date.now() - Number(localStorage.getItem(storageKey.value)) <
      ASK_AGAIN_AFTER_DAYS * 24 * 60 * 60 * 1000
  })
  const shown = computed(
    () =>
      !coachingStore.isCoachingMode &&
      !impersonation.value &&
      !isPostponed.value &&
      consent.value?.granted === true &&
      consent.value.version === AI_CONSENT_FOR_GOOGLE_ONLY
  )

  async function allow() {
    saving.value = true
    try {
      await $fetch('/api/user/ai-consent', {
        method: 'PUT',
        body: { granted: true, version: AI_CONSENT_VERSION }
      })
      consent.value = { granted: true, version: AI_CONSENT_VERSION }
      toast.add({ title: t.value('ai_permission_saved'), color: 'success' })
    } catch {
      toast.add({ title: t.value('ai_permission_failed'), color: 'error' })
    } finally {
      saving.value = false
    }
  }
</script>

<template>
  <section
    v-if="shown"
    aria-labelledby="ai-permission-title"
    class="space-y-3 rounded-xl border border-default bg-default p-4 text-sm text-muted sm:p-5"
    data-testid="ai-permission"
  >
    <h2 id="ai-permission-title" class="text-base font-semibold text-highlighted">
      {{ t('ai_permission_title') }}
    </h2>
    <p>{{ t('ai_permission_body') }}</p>
    <ul class="list-disc space-y-1 ps-5">
      <li v-for="item in SHARED_DATA" :key="item">{{ t(`ai_permission_data_${item}`) }}</li>
    </ul>
    <p>{{ t('ai_permission_purpose') }}</p>
    <p>{{ t('ai_permission_before') }} {{ t('ai_permission_withdraw') }}</p>
    <div class="flex flex-wrap items-center gap-2">
      <UButton :label="t('ai_permission_allow')" :loading="saving" @click="allow" />
      <UButton
        color="neutral"
        variant="outline"
        :label="t('ai_permission_later')"
        :disabled="saving"
        @click="later"
      />
      <UButton
        to="/privacy"
        target="_blank"
        color="neutral"
        variant="ghost"
        :label="$t({ key: 'navigation_settings_privacy_policy', ns: 'common' })"
      />
    </div>
  </section>
</template>
