<template>
  <div class="space-y-6">
    <div v-if="status === 'loading'" class="flex justify-center py-12">
      <UIcon name="i-heroicons-arrow-path" class="size-8 animate-spin text-primary" />
    </div>

    <template v-else-if="pending">
      <div class="text-center">
        <img src="/media/logo.webp" alt="Coach Watts" class="mx-auto size-10 object-contain" />
        <h1 class="mt-4 text-xl font-bold text-gray-900 dark:text-white">
          {{ t('handoff.title') }}
        </h1>
        <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
          {{ t('handoff.description') }}
        </p>
      </div>

      <div class="rounded-xl border border-gray-200 p-4 dark:border-gray-800">
        <p v-if="pending.user.name" class="truncate font-bold text-gray-900 dark:text-white">
          {{ pending.user.name }}
        </p>
        <p class="truncate text-sm text-gray-500 dark:text-gray-400">{{ pending.user.email }}</p>
      </div>

      <UAlert
        v-if="pending.replaces"
        color="warning"
        variant="subtle"
        icon="i-heroicons-exclamation-triangle"
        :description="t('handoff.replaces', { email: pending.replaces.email || '' })"
      />

      <div class="space-y-3">
        <UButton
          block
          size="lg"
          color="primary"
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
          size="lg"
          color="neutral"
          variant="ghost"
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

    <div v-else class="space-y-4 text-center">
      <p role="alert" class="text-sm text-gray-700 dark:text-gray-300">
        {{ t('handoff.expired') }}
      </p>
      <UButton
        color="primary"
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
