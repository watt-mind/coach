<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { AI_CONSENT_FOR_GOOGLE_ONLY, AI_CONSENT_VERSION } from '#shared/ai-consent'

  /** Asks athletes whose permission names only Google, as the mobile app does after its update. */
  type Consent = { granted: boolean | null; version: string | null }

  const ASK_AGAIN_AFTER_DAYS = 30
  const SHARED_DATA = ['workouts', 'health', 'checkins', 'meals', 'plans', 'chat'] as const

  const { t } = useTranslate('dashboard')
  const { data: session } = useAuth()
  const coachingStore = useCoachingStore()
  const impersonation = useCookie('auth.impersonation_meta')
  const toast = useToast()

  const shown = ref(false)
  const saving = ref(false)
  const storageKey = computed(
    () => `ai-permission-later:${(session.value?.user as { id?: string } | undefined)?.id}`
  )

  function wasPostponed() {
    try {
      const at = Number(localStorage.getItem(storageKey.value))
      return Date.now() - at < ASK_AGAIN_AFTER_DAYS * 24 * 60 * 60 * 1000
    } catch {
      return false
    }
  }

  onMounted(async () => {
    if (coachingStore.isCoachingMode || impersonation.value || wasPostponed()) return
    try {
      const consent = await $fetch<Consent>('/api/user/ai-consent')
      shown.value = consent.granted === true && consent.version === AI_CONSENT_FOR_GOOGLE_ONLY
    } catch (error) {
      console.warn('Could not load the AI permission', error)
    }
  })

  function later() {
    shown.value = false
    try {
      localStorage.setItem(storageKey.value, String(Date.now()))
    } catch {
      // Asked again on the next visit
    }
  }

  async function allow() {
    saving.value = true
    try {
      await $fetch('/api/user/ai-consent', {
        method: 'PUT',
        body: { granted: true, version: AI_CONSENT_VERSION }
      })
      shown.value = false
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
