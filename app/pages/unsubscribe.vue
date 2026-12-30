<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('auth')

  const route = useRoute()
  const token = route.query.token as string
  const status = ref<'idle' | 'loading' | 'success' | 'error'>('idle')
  const message = ref('')

  definePageMeta({
    layout: 'simple',
    auth: false // Publicly accessible
  })

  useHead({
    title: () => t.value('unsubscribe_page_title')
  })

  async function handleUnsubscribe() {
    if (!token) {
      status.value = 'error'
      message.value = t.value('unsubscribe_invalid')
      return
    }

    status.value = 'loading'
    try {
      const response = await ($fetch as any)('/api/auth/unsubscribe', {
        method: 'POST',
        body: { token }
      })

      if (response.success) {
        status.value = 'success'
        message.value = t.value('unsubscribe_success')
      }
    } catch (err: any) {
      status.value = 'error'
      message.value = serverError(err) || t.value('unsubscribe_error')
    }
  }

  // Auto-trigger if token is present
  onMounted(() => {
    if (token) {
      handleUnsubscribe()
    } else {
      status.value = 'error'
      message.value = t.value('unsubscribe_no_token')
    }
  })
</script>

<template>
  <div class="text-center">
    <h1 class="public-title-small">
      {{ t('unsubscribe_heading') }}
    </h1>

    <div
      v-if="status === 'loading' || status === 'idle'"
      class="mt-6 flex flex-col items-center gap-4"
    >
      <UIcon name="i-ph-circle-notch-bold" class="size-8 animate-spin text-primary" />
      <p class="text-sm text-muted">{{ t('unsubscribe_processing') }}</p>
    </div>

    <div v-else-if="status === 'success'" role="status">
      <UIcon name="i-ph-check-circle-bold" class="mt-6 size-10 text-success" />
      <p class="mt-3 font-medium text-highlighted">{{ message }}</p>
      <p class="mt-2 text-sm text-muted">{{ t('unsubscribe_update_later') }}</p>
      <UButton
        to="/dashboard"
        color="neutral"
        variant="outline"
        size="xl"
        class="public-action mt-6"
      >
        {{ t('unsubscribe_dashboard') }}
      </UButton>
    </div>

    <div v-else-if="status === 'error'" role="alert">
      <UIcon name="i-ph-warning-circle-bold" class="mt-6 size-10 text-error" />
      <p class="mt-3 font-medium text-highlighted">{{ t('unsubscribe_failed') }}</p>
      <p class="mt-2 text-sm text-muted">{{ message }}</p>
      <UButton to="/login" color="primary" size="xl" class="public-action mt-6">
        {{ t('unsubscribe_login') }}
      </UButton>
    </div>
  </div>
</template>
