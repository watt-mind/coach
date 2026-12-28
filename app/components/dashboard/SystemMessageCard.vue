<template>
  <div v-if="message">
    <UAlert
      :title="undefined"
      :color="isAdvert ? 'gray' : color"
      :variant="variant"
      :icon="icon"
      :close="{
        icon: 'i-ph-x-bold',
        color: 'neutral',
        variant: 'link',
        onClick: (e: Event) => e.stopPropagation()
      }"
      class="w-full bg-default ring-default"
      :class="[{ 'cursor-pointer': isShare || !!message.targetUrl }]"
      :ui="{
        root: 'rounded-xl p-4 sm:px-5',
        icon: isAdvert ? 'text-warning' : isShare ? 'text-primary' : undefined,
        close: isAdvert
          ? 'text-muted hover:text-highlighted transition-colors'
          : isShare
            ? 'text-muted hover:text-highlighted transition-colors'
            : undefined,
        description: 'w-full'
      }"
      @click="
        () => {
          void handleClick()
        }
      "
      @update:open="dismiss"
    >
      <template #description>
        <div
          class="flex flex-col lg:flex-row lg:items-center justify-between gap-4 lg:gap-8 relative z-10"
        >
          <div class="flex flex-col gap-2 lg:gap-1 flex-1 min-w-0">
            <h3 v-if="message.title" class="text-base font-semibold text-highlighted">
              {{ message.title }}
            </h3>
            <!-- eslint-disable vue/no-v-html -- system messages are written by admins -->
            <div
              class="prose dark:prose-invert max-w-none text-sm leading-relaxed"
              :class="{
                'prose-strong:text-warning prose-strong:font-semibold': isAdvert,
                'prose-strong:text-default prose-strong:font-semibold': isShare
              }"
              v-html="parsedContent"
            ></div>
            <!-- eslint-enable vue/no-v-html -->
          </div>

          <div
            v-if="message.actionLabel"
            class="mt-1 lg:mt-0 flex flex-col gap-2 items-start lg:items-end shrink-0"
          >
            <UButton
              :label="message.actionLabel"
              size="xs"
              :color="isAdvert || isShare ? 'primary' : color"
              variant="solid"
              @click.stop="handleAction"
            />
            <span
              v-if="isAdvert"
              class="text-2xs text-muted font-medium ml-1 mt-0.5 whitespace-nowrap"
            >
              {{ t('system_message_no_commitment') }}
            </span>
            <span
              v-else-if="isShare"
              class="text-2xs text-default font-medium ml-1 mt-0.5 whitespace-nowrap"
            >
              {{ t('system_message_reward') }}
            </span>
          </div>
        </div>
      </template>
    </UAlert>

    <LazyDashboardShareCoachWattsModal
      v-if="hasShareModalOpened"
      v-model:open="isShareModalOpen"
      :reward-enabled="true"
      :message-id="message.id"
      @claimed="handleRewardClaimed"
    />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('dashboard')
  const toast = useToast()

  interface DashboardSystemMessage {
    id: string
    title?: string | null
    content?: string | null
    type?: string | null
    targetUrl?: string | null
    actionLabel?: string | null
  }

  const message = ref<DashboardSystemMessage | null>(null)
  const parsedContent = ref('')
  const isShareModalOpen = ref(false)
  const hasShareModalOpened = useOpenedOnce(isShareModalOpen)
  const { trackSharePromptView } = useAnalytics()

  const typeConfig: Record<string, { color: string; icon: string }> = {
    INFO: { color: 'info', icon: 'i-ph-info-bold' },
    WARNING: { color: 'warning', icon: 'i-ph-warning-bold' },
    ERROR: { color: 'error', icon: 'i-ph-warning-circle-bold' },
    SUCCESS: { color: 'success', icon: 'i-ph-check-circle-bold' },
    ADVERT: { color: 'warning', icon: 'i-ph-megaphone-bold' },
    SHARE: { color: 'primary', icon: 'i-ph-share-network-bold' }
  }

  const color = computed(() => (typeConfig[message.value?.type || '']?.color || 'primary') as any)
  const icon = computed(() => typeConfig[message.value?.type || '']?.icon || 'i-ph-info-bold')
  const isAdvert = computed(() => message.value?.type === 'ADVERT')
  const isShare = computed(() => message.value?.type === 'SHARE')
  const variant = 'subtle'

  async function fetchMessage() {
    try {
      const { message: msg } = (await ($fetch as any)('/api/system-messages/latest')) as {
        message: DashboardSystemMessage | null
      }
      if (msg?.content) {
        const { marked } = await import('marked')
        parsedContent.value = marked.parse(msg.content) as string
      } else {
        parsedContent.value = ''
      }
      message.value = msg
      if (msg?.type === 'SHARE') {
        trackSharePromptView('SHARE')
      }
    } catch (e) {
      console.error('Failed to fetch system message', e)
    }
  }

  function openShareModal() {
    isShareModalOpen.value = true
  }

  function handleClick() {
    if (isShare.value) {
      openShareModal()
      return
    }

    if (message.value?.targetUrl) {
      navigateTo(message.value.targetUrl, { external: true })
    }
  }

  function handleAction() {
    if (isShare.value) {
      openShareModal()
      return
    }

    if (message.value?.targetUrl) {
      navigateTo(message.value.targetUrl, { external: true })
    }
  }

  function handleRewardClaimed() {
    message.value = null
  }

  async function dismiss() {
    if (!message.value) return

    const dismissed = message.value
    message.value = null

    try {
      await $fetch<any, string & {}>('/api/system-messages/dismiss', {
        method: 'POST',
        body: { messageId: dismissed.id }
      })
    } catch {
      message.value = dismissed
      toast.add({ title: t.value('system_message_dismiss_failed'), color: 'error' })
    }
  }

  onMounted(fetchMessage)
</script>
