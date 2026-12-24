<template>
  <div v-if="message">
    <UAlert
      :title="undefined"
      :color="isAdvert ? 'gray' : color"
      :variant="variant"
      :icon="icon"
      :close="{
        icon: 'i-lucide-x',
        color: 'neutral',
        variant: 'link',
        onClick: (e: Event) => e.stopPropagation()
      }"
      class="mb-6 w-full transition-all duration-200"
      :class="[
        { 'cursor-pointer': isShare || !!message.targetUrl },
        isAdvert
          ? 'bg-warning/10! lg:bg-warning/10! ring-1 ring-warning/25!'
          : isShare
            ? 'bg-elevated! lg:bg-elevated! ring-1 ring-default!'
            : 'hover:bg-muted/50'
      ]"
      :ui="{
        root: 'rounded-none sm:rounded-lg',
        icon: isAdvert ? 'text-warning' : isShare ? 'text-info' : undefined,
        close: isAdvert
          ? 'text-muted hover:text-highlighted transition-colors'
          : isShare
            ? 'text-info hover:text-default transition-colors'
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
            <h3
              v-if="message.title"
              class="text-base font-semibold text-highlighted"
              :class="
                isAdvert
                  ? 'text-highlighted font-semibold lg:text-base'
                  : isShare
                    ? 'text-default font-semibold lg:text-base'
                    : 'text-highlighted'
              "
            >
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
              :color="isAdvert ? 'warning' : isShare ? 'primary' : color"
              variant="solid"
              class="font-semibold transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 lg:brightness-105 lg:px-6 lg:py-2"
              :class="
                isAdvert
                  ? 'shadow-lg shadow-amber-500/20 hover:shadow-amber-500/35'
                  : isShare
                    ? 'shadow-lg shadow-sky-500/20 hover:shadow-sky-500/35'
                    : ''
              "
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

    <DashboardShareCoachWattsModal
      v-model:open="isShareModalOpen"
      :reward-enabled="true"
      :message-id="message.id"
      @claimed="handleRewardClaimed"
    />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { marked } from 'marked'

  const { t } = useTranslate('dashboard')

  interface DashboardSystemMessage {
    id: string
    title?: string | null
    content?: string | null
    type?: string | null
    targetUrl?: string | null
    actionLabel?: string | null
  }

  const message = ref<DashboardSystemMessage | null>(null)
  const isShareModalOpen = ref(false)
  const { trackSharePromptView } = useAnalytics()

  const parsedContent = computed(() => {
    if (!message.value?.content) return ''
    return marked.parse(message.value.content) as string
  })

  const typeConfig: Record<string, { color: string; icon: string }> = {
    INFO: { color: 'info', icon: 'i-lucide-info' },
    WARNING: { color: 'warning', icon: 'i-lucide-triangle-alert' },
    ERROR: { color: 'error', icon: 'i-lucide-circle-alert' },
    SUCCESS: { color: 'success', icon: 'i-lucide-circle-check' },
    ADVERT: { color: 'warning', icon: 'i-lucide-sparkles' },
    SHARE: { color: 'primary', icon: 'i-lucide-share-2' }
  }

  const color = computed(() => (typeConfig[message.value?.type || '']?.color || 'primary') as any)
  const icon = computed(() => typeConfig[message.value?.type || '']?.icon || 'i-lucide-info')
  const isAdvert = computed(() => message.value?.type === 'ADVERT')
  const isShare = computed(() => message.value?.type === 'SHARE')
  const variant = 'subtle'

  async function fetchMessage() {
    try {
      const { message: msg } = (await ($fetch as any)('/api/system-messages/latest')) as {
        message: DashboardSystemMessage | null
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

    const id = message.value.id
    message.value = null

    try {
      await $fetch<any, string & {}>('/api/system-messages/dismiss', {
        method: 'POST',
        body: { messageId: id }
      })
    } catch (e) {
      console.error('Failed to dismiss message', e)
    }
  }

  onMounted(fetchMessage)
</script>
