<template>
  <div class="space-y-6">
    <div v-if="status === 'loading'" class="flex justify-center py-12">
      <UIcon name="i-ph-circle-notch-bold" class="size-8 animate-spin text-primary" />
    </div>

    <template v-else-if="pending">
      <div class="text-center">
        <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
          {{ t('handoff.title') }}
        </h1>
        <p class="mt-2 text-sm text-muted">{{ t('handoff.description') }}</p>
      </div>

      <div class="rounded-lg bg-muted p-4">
        <p v-if="pending.user.name" class="truncate font-semibold text-highlighted">
          {{ pending.user.name }}
        </p>
        <p class="truncate text-sm text-muted">{{ pending.user.email }}</p>
      </div>

      <UAlert
        v-if="pending.replaces"
        color="warning"
        variant="subtle"
        icon="i-ph-warning-bold"
        :description="t('handoff.replaces', { email: pending.replaces.email || '' })"
      />

      <div class="space-y-3">
        <UButton
          block
          size="xl"
          color="primary"
          class="min-h-11"
          :label="t('handoff.continue')"
          :loading="busy"
          @click="
            () => {
              void confirm()
            }
          "
        />
        <UButton
          block
          size="xl"
          color="neutral"
          variant="outline"
          class="min-h-11"
          :label="t('handoff.cancel')"
          :disabled="busy"
          @click="
            () => {
              void cancel()
            }
          "
        />
      </div>
    </template>

    <div v-else class="space-y-6 text-center">
      <h1 class="sr-only">{{ t('handoff.sign_in') }}</h1>
      <p role="alert" class="text-sm text-default">{{ t('handoff.expired') }}</p>
      <UButton
        color="primary"
        size="xl"
        class="min-h-11"
        :label="t('handoff.sign_in')"
        :to="`/login?callbackUrl=${encodeURIComponent(returnTo)}`"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { sanitizeCallbackUrl } from '#shared/safe-callback-url'

  interface HandoffAccount {
    name: string | null
    email: string | null
  }

  definePageMeta({
    layout: 'simple',
    auth: false
  })

  const { t } = useTranslate('auth')
  const route = useRoute()
  const returnTo = sanitizeCallbackUrl(route.query.returnTo, '/')

  const status = ref<'loading' | 'ready'>('loading')
  const busy = ref(false)
  const pending = ref<{
    user: HandoffAccount & { id: string }
    replaces: HandoffAccount | null
  } | null>(null)

  useHead({
    title: () => t.value('handoff.title'),
    meta: [{ name: 'robots', content: 'noindex' }]
  })

  // The cookie behind these requests is only sent to the handoff API, so load in the browser.
  onMounted(async () => {
    try {
      pending.value = await $fetch<any, string & {}>('/api/auth/app-web-handoff/pending')
    } catch {
      pending.value = null
    } finally {
      status.value = 'ready'
    }
  })

  async function confirm() {
    busy.value = true
    try {
      const { url } = await $fetch<any, string & {}>('/api/auth/app-web-handoff/confirm', {
        method: 'POST',
        body: { returnTo, userId: pending.value?.user.id }
      })
      await navigateTo(url, { external: true, replace: true })
    } catch {
      pending.value = null
      busy.value = false
    }
  }

  async function cancel() {
    const signedIn = Boolean(pending.value?.replaces)
    busy.value = true
    try {
      await $fetch<any, string & {}>('/api/auth/app-web-handoff/cancel', { method: 'POST' })
    } catch {
      // The pending sign-in expires on its own; leaving the page is enough.
    }
    await navigateTo(signedIn ? '/dashboard' : '/login', { replace: true })
  }
</script>
