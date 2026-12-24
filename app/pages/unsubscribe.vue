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
        message.value = response.message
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
  <div class="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900 px-4">
    <div class="max-w-md w-full text-center">
      <div class="mb-8">
        <img src="/media/logo.webp" alt="Coach Watts" class="h-16 mx-auto" />
      </div>

      <UCard>
        <template #header>
          <h1 class="text-2xl font-bold text-gray-900 dark:text-white">
            {{ t('unsubscribe_heading') }}
          </h1>
        </template>

        <div class="py-4">
          <div v-if="status === 'loading'" class="flex flex-col items-center">
            <UIcon
              name="i-ph-circle-notch-bold"
              class="w-12 h-12 animate-spin text-primary-500 mb-4"
            />
            <p class="text-gray-600 dark:text-gray-400">{{ t('unsubscribe_processing') }}</p>
          </div>

          <div v-else-if="status === 'success'" class="space-y-4">
            <div class="flex justify-center">
              <div class="bg-success-100 dark:bg-success-900/30 p-3 rounded-full">
                <UIcon
                  name="i-ph-check-circle-bold"
                  class="w-12 h-12 text-success-600 dark:text-success-400"
                />
              </div>
            </div>
            <p class="text-lg font-medium text-gray-900 dark:text-white">{{ message }}</p>
            <p class="text-sm text-gray-500">
              {{ t('unsubscribe_update_later') }}
            </p>
            <div class="pt-4">
              <UButton to="/dashboard" color="neutral" variant="outline">{{
                t('unsubscribe_dashboard')
              }}</UButton>
            </div>
          </div>

          <div v-else-if="status === 'error'" class="space-y-4">
            <div class="flex justify-center">
              <div class="bg-error-100 dark:bg-error-900/30 p-3 rounded-full">
                <UIcon
                  name="i-ph-warning-circle-bold"
                  class="w-12 h-12 text-error-600 dark:text-error-400"
                />
              </div>
            </div>
            <p class="text-lg font-medium text-gray-900 dark:text-white">
              {{ t('unsubscribe_failed') }}
            </p>
            <p class="text-sm text-gray-500">{{ message }}</p>
            <div class="pt-4">
              <UButton to="/login" color="primary">{{ t('unsubscribe_login') }}</UButton>
            </div>
          </div>
        </div>
      </UCard>

      <p class="mt-8 text-xs text-gray-400">{{ t('unsubscribe_footer') }}</p>
    </div>
  </div>
</template>
