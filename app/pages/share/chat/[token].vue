<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { chatRoomName } from '~/utils/stored-texts'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('share')
  const { t: tChat } = useTranslate('chat')
  const { formatLocalizedDate } = useLocalizedDate()

  const { timezone } = useFormat()

  // Public share page - accessible to everyone (authenticated or not)
  definePageMeta({
    layout: 'share'
  })

  const route = useRoute()
  const token = computed(() => String(route.params.token || ''))

  const {
    data: chatData,
    pending: loading,
    error: fetchError
  } = (await useAsyncData<any>(
    () => `share-chat-${token.value}`,
    () => ($fetch as any)(`/api/share/chat/${token.value}`),
    { watch: [token] }
  )) as any

  if (import.meta.server && (!chatData.value || fetchError.value)) {
    const event = useRequestEvent()
    if (event) setResponseStatus(event, fetchError.value?.statusCode ?? 404)
  }

  const error = computed(() => {
    if (fetchError.value) {
      return serverError(fetchError.value) || t.value('chat_load_failed')
    }
    return null
  })

  // Formatters
  function formatDate(date: string | Date) {
    if (!date) return ''
    return formatLocalizedDate(date, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: timezone.value
    })
  }

  const pageTitle = computed(() =>
    chatData.value
      ? `${t.value('chat_meta_title', { name: chatRoomName(chatData.value.name, tChat.value) || t.value('chat_title_name') })} | Coach Watts`
      : `${t.value('chat_meta_title_fallback')} | Coach Watts`
  )
  const pageDescription = computed(() => {
    if (chatData.value) {
      const user = chatData.value.user?.name || t.value('common_default_user')
      return t.value('chat_meta_description', { user })
    }
    return t.value('chat_meta_description_fallback')
  })

  useHead({
    title: () =>
      chatData.value
        ? t.value('chat_meta_title', {
            name: chatRoomName(chatData.value.name, tChat.value) || t.value('chat_title_name')
          })
        : t.value('chat_meta_title_fallback'),
    meta: [
      { name: 'description', content: pageDescription },
      { property: 'og:title', content: pageTitle },
      { property: 'og:description', content: pageDescription },
      { property: 'og:type', content: 'article' },
      { name: 'twitter:title', content: pageTitle },
      { name: 'twitter:description', content: pageDescription }
    ]
  })
</script>

<template>
  <div>
    <SharePageState v-if="loading" loading :message="t('chat_loading')" />
    <SharePageState v-else-if="error" :message="error" />

    <template v-else-if="chatData">
      <SharePageHeader
        :byline="chatData.user?.name || t('common_default_user')"
        :image="chatData.user?.image || null"
        :name="chatData.user?.name || t('common_user')"
        :title="chatRoomName(chatData.name, tChat) || t('chat_default_title')"
      >
        <span>{{ t('chat_shared_from', { date: formatDate(chatData.createdAt) }) }}</span>
      </SharePageHeader>

      <div class="public-wrap py-6 lg:py-10">
        <div class="max-w-3xl space-y-6 rounded-xl border border-default bg-default p-4 sm:p-6">
          <div v-for="message in chatData.messages" :key="message.id" class="flex flex-col">
            <div
              v-if="message.role === 'user'"
              class="max-w-[85%] self-end rounded-xl rounded-tr-lg bg-accented px-4 py-2 text-sm text-highlighted"
            >
              <span class="sr-only">{{ chatData.user?.name || t('common_default_user') }}</span>
              <ChatMessageContent
                :message="message"
                :show-tools="false"
                :show-charts="false"
                :show-approvals="false"
              />
            </div>
            <div v-else class="text-sm text-default">
              <span class="sr-only">Coach Watts</span>
              <ChatMessageContent
                :message="message"
                :show-tools="false"
                :show-charts="false"
                :show-approvals="false"
              />
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
