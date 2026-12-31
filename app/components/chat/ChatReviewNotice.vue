<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { currentLanguage } from '~/utils/date-locale'

  type Notice = { id: string; title: string; message: string; link: string | null }

  const { t } = useTranslate('chat')
  const notificationStore = useNotificationStore()
  const notice = ref<Notice | null>(null)
  const confirmed = ref(false)

  const visible = computed(
    () =>
      !!notice.value &&
      !confirmed.value &&
      // Read in the inbox in the meantime
      !notificationStore.notifications.some((n) => n.id === notice.value?.id && n.read)
  )

  onMounted(async () => {
    try {
      const data = await $fetch<{ notice: Notice | null }>('/api/chat/review-notice', {
        query: { lang: currentLanguage() }
      })
      notice.value = data.notice
    } catch (error) {
      // The notice stays unread and shows on the next visit
      console.warn('Could not load the notice about the chat review', error)
    }
  })

  async function confirm() {
    if (!notice.value) return
    confirmed.value = true
    confirmed.value = await notificationStore.markAsRead(notice.value.id)
  }
</script>

<template>
  <section
    v-if="visible && notice"
    aria-labelledby="chat-review-notice-title"
    class="m-2 shrink-0 rounded-xl border border-default bg-default p-3 sm:mx-0 sm:p-4"
    data-testid="chat-review-notice"
  >
    <div class="mx-auto flex max-h-[40dvh] max-w-3xl flex-col gap-3 sm:flex-row sm:items-start">
      <div class="max-h-full min-h-0 min-w-0 flex-1 space-y-1 overflow-y-auto">
        <h2 id="chat-review-notice-title" class="text-sm font-semibold text-highlighted">
          {{ notice.title }}
        </h2>
        <p class="break-words text-xs text-muted sm:text-sm">{{ notice.message }}</p>
      </div>
      <div class="flex shrink-0 items-center justify-end gap-2">
        <UButton
          v-if="notice.link"
          :to="notice.link"
          target="_blank"
          color="neutral"
          variant="ghost"
          size="sm"
          :label="$t({ key: 'navigation_settings_privacy_policy', ns: 'common' })"
        />
        <UButton
          color="neutral"
          variant="outline"
          size="sm"
          :label="t('review_notice_confirm')"
          @click="confirm"
        />
      </div>
    </div>
  </section>
</template>
