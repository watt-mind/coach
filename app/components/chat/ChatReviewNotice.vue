<script setup lang="ts">
  import { useTolgee, useTranslate } from '@tolgee/vue'

  type Notice = { id: string; title: string; message: string; link: string | null }

  const { t } = useTranslate('chat')
  const tolgee = useTolgee(['language'])
  const notificationStore = useNotificationStore()
  const notice = usePageState<Notice | null>('chat-review-notice', () => null)
  const fetchPage = usePageFetch()
  const confirmed = ref(false)

  const visible = computed(
    () =>
      !!notice.value &&
      !confirmed.value &&
      // Read in the inbox in the meantime
      !notificationStore.notifications.some((n) => n.id === notice.value?.id && n.read)
  )

  let request = 0
  async function load() {
    const current = ++request
    try {
      const data = await fetchPage('/api/chat/review-notice', {
        query: { lang: tolgee.value.getLanguage() }
      })
      if (current === request) notice.value = data.notice
    } catch (error) {
      if (import.meta.server) throw error
      // The notice stays unread and shows on the next visit
      console.warn('Could not load the notice about the chat review', error)
    }
  }

  // The page can take over the language of the profile after it has loaded
  watch(() => tolgee.value.getLanguage(), load)

  async function confirm() {
    if (!notice.value) return
    confirmed.value = true
    confirmed.value = await notificationStore.markAsRead(notice.value.id)
    if (confirmed.value) notice.value = null
  }

  await usePageLoad('chat-review-notice', load)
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
