<template>
  <aside
    :aria-label="$t({ key: 'quick_capture', ns: 'a11y' })"
    :inert="!isVisible"
    class="fixed bottom-4 right-2 z-40 max-xl:hidden transition-[width,opacity,transform,bottom,border-radius] ease-[cubic-bezier(0.4,0,0.2,1)] flex flex-col items-end max-w-2xl"
    :class="[
      !isVisible ? 'opacity-0 translate-y-10 pointer-events-none' : 'opacity-100 translate-y-0',
      shouldBeWide ? 'w-full duration-700 delay-0' : 'w-11 duration-700 delay-300'
    ]"
    @mouseenter="onMouseEnter"
    @mouseleave="onMouseLeave"
  >
    <!-- Chat Overlay -->
    <Transition
      enter-active-class="transition duration-500 ease-out"
      enter-from-class="transform scale-95 opacity-0 translate-y-8"
      enter-to-class="transform scale-100 opacity-100 translate-y-0"
      leave-active-class="transition duration-300 ease-in"
      leave-from-class="transform scale-100 opacity-100 translate-y-0"
      leave-to-class="transform scale-95 opacity-0 translate-y-8"
    >
      <div
        v-if="isExpanded"
        class="w-full max-h-[60vh] mb-4 rounded-xl bg-default border border-default overflow-hidden flex flex-col ring-1 ring-black/5 dark:ring-white/10 origin-bottom transition-[max-height,border-radius] duration-500"
      >
        <!-- Header -->
        <div
          class="px-4 py-2 border-b border-default flex items-center justify-between bg-muted shrink-0"
        >
          <div class="flex items-center gap-2">
            <UIcon name="i-ph-sparkle-bold" class="w-4 h-4 text-muted" />
            <span class="text-xs font-medium text-muted">{{
              t('quick_capture_preview_header')
            }}</span>
          </div>
          <div class="flex items-center gap-1">
            <UButton
              :to="currentRoomId ? `/chat?room=${currentRoomId}` : '/chat'"
              :label="t('quick_capture_full_chat')"
              icon="i-ph-arrows-out-bold"
              color="neutral"
              variant="ghost"
              size="xs"
            />
            <UButton
              :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
              icon="i-ph-x-bold"
              color="neutral"
              variant="ghost"
              size="xs"
              @click="
                () => {
                  void closeChat()
                }
              "
            />
          </div>
        </div>

        <!-- Message List -->
        <div
          ref="scrollContainer"
          role="log"
          aria-live="off"
          class="flex-1 overflow-y-auto p-4 space-y-4 scroll-smooth"
        >
          <template v-if="chatMessages.length">
            <div
              v-for="message in chatMessages"
              :key="message.id"
              :class="[
                'flex flex-col gap-1',
                message.role === 'user' ? 'items-end' : 'items-start'
              ]"
            >
              <div
                :class="[
                  'max-w-[85%] rounded-xl px-4 py-2 text-sm',
                  message.role === 'user'
                    ? 'bg-primary text-inverted font-medium shadow-sm'
                    : 'bg-elevated text-highlighted border border-default'
                ]"
              >
                <LazyChatMessageContent
                  :message="message"
                  :show-charts="true"
                  :show-approvals="false"
                />
              </div>
            </div>

            <!-- Typing Indicator -->

            <div
              v-if="isAnswering"
              class="flex items-center gap-2 text-xs text-muted font-medium px-2"
            >
              <UIcon name="i-ph-dots-three-bold" class="w-4 h-4 animate-pulse" />
              {{ t('quick_capture_thinking') }}
            </div>

            <div
              v-if="needsApproval"
              class="flex flex-col items-start gap-2 rounded-lg border border-default bg-muted p-3 text-sm"
            >
              <p>{{ t('quick_capture_needs_approval') }}</p>
              <UButton
                :to="`/chat?room=${currentRoomId}`"
                :label="t('quick_capture_review_approval')"
                icon="i-ph-shield-check-bold"
                color="primary"
                variant="solid"
                size="xs"
                @click="
                  () => {
                    void closeChat()
                  }
                "
              />
            </div>
          </template>
        </div>
      </div>
    </Transition>

    <div class="sr-only" aria-live="polite">{{ answerAnnouncement }}</div>

    <!-- Animated Pill / Input Container -->
    <div
      class="w-full bg-default backdrop-blur-xl border border-default p-1.5 shadow-lg transition-all duration-700 ease-[cubic-bezier(0.4,0,0.2,1)] relative group overflow-hidden h-11 rounded-full"
      :class="shouldBeWide ? '' : 'cursor-pointer hover:bg-default'"
    >
      <!-- Expanded Input View -->
      <div
        class="absolute inset-0 px-1 transition-opacity flex items-center"
        :class="
          shouldBeWide
            ? 'opacity-100 pointer-events-auto duration-500 delay-300'
            : 'opacity-0 pointer-events-none duration-200 delay-0'
        "
      >
        <UInput
          v-model="input"
          :aria-label="t('quick_capture_placeholder_ask')"
          :placeholder="
            isExpanded ? t('quick_capture_placeholder_reply') : t('quick_capture_placeholder_ask')
          "
          size="lg"
          variant="none"
          class="w-full"
          :loading="isAnswering"
          :ui="{
            base: 'pe-16 sm:pe-20',
            leading:
              chatMessages.length > 0 ? 'cursor-pointer hover:text-primary transition-colors' : ''
          }"
          @keyup.enter="handleSubmit"
          @focus="isFocused = true"
          @blur="isFocused = false"
        >
          <template #leading>
            <UIcon
              v-press="chatMessages.length > 0"
              :aria-label="$t({ key: 'a11y_expand', ns: 'common' })"
              :aria-expanded="chatMessages.length > 0 ? isExpanded : undefined"
              :aria-hidden="chatMessages.length === 0"
              name="i-ph-sparkle-bold"
              class="w-5 h-5 transition-colors"
              :class="[shouldBeWide ? 'animate-pulse text-primary' : 'text-dimmed']"
              @click="
                () => {
                  void toggleExpand()
                }
              "
            />
          </template>
          <template #trailing>
            <div class="flex items-center gap-2 mr-1">
              <kbd
                v-if="!input && !isExpanded"
                class="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded border border-default text-2xs font-medium text-muted"
              >
                {{ t('quick_capture_ask_coach') }}
              </kbd>
              <UButton
                v-else
                :aria-label="
                  isExpanded
                    ? $t({ key: 'a11y_send', ns: 'common' })
                    : $t({ key: 'a11y_open', ns: 'common' })
                "
                :icon="isExpanded ? 'i-ph-paper-plane-tilt-bold' : 'i-ph-arrow-up-right-bold'"
                color="primary"
                variant="solid"
                size="sm"
                class="px-2.5 sm:px-4"
                :loading="isAnswering"
                @click="
                  () => {
                    void handleSubmit()
                  }
                "
              />
            </div>
          </template>
        </UInput>
      </div>

      <!-- Minimized Pill View -->
      <div
        class="absolute inset-0 flex items-center justify-center bg-primary text-inverted transition-opacity"
        :class="
          shouldBeWide
            ? 'opacity-0 pointer-events-none duration-200 delay-0'
            : 'opacity-100 duration-500 delay-300'
        "
      >
        <UIcon name="i-ph-chat-circle-dots-bold" class="size-5" />
        <span class="sr-only">{{ t('quick_capture_ask_coach') }}</span>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('common')

  const input = ref('')
  const isVisible = ref(false)
  const isExpanded = ref(false)
  const isHovered = ref(false)
  const isFocused = ref(false)
  const scrollContainer = ref<HTMLElement | null>(null)

  const route = useRoute()
  const toast = useToast()
  const { errorText } = useServerMessage()
  const { refresh: refreshRuns } = useUserRuns()

  // Sticky Hover Logic
  let hoverTimeout: ReturnType<typeof setTimeout> | null = null
  let closeTimer: ReturnType<typeof setTimeout> | null = null
  function onMouseEnter() {
    if (hoverTimeout) {
      clearTimeout(hoverTimeout)
      hoverTimeout = null
    }
    isHovered.value = true
  }
  function onMouseLeave() {
    if (hoverTimeout) clearTimeout(hoverTimeout)
    hoverTimeout = setTimeout(() => {
      hoverTimeout = null
      isHovered.value = false
    }, 3000) // Keep it expanded for 3s after mouse leaves
  }

  const {
    roomId: currentRoomId,
    messages: chatMessages,
    isAnswering,
    needsApproval,
    send: sendQuestion,
    reset: resetChat
  } = useQuickChat()

  // Screen readers get a new answer once, when it is complete, not while it streams.
  const answerAnnouncement = ref('')
  watch(isAnswering, (answering) => {
    if (answering) {
      answerAnnouncement.value = ''
      return
    }
    const last = chatMessages.value.at(-1)
    if (last?.role !== 'assistant') return
    const text = (last.parts || [])
      .filter((part: any) => part.type === 'text')
      .map((part: any) => part.text)
      .join(' ')
      .trim()
    if (text) answerAnnouncement.value = `${t.value({ key: 'answer_ready', ns: 'a11y' })}: ${text}`
  })

  // Logic to determine if we should be in full-width mode
  const shouldBeWide = computed(() => {
    return (
      isHovered.value ||
      isFocused.value ||
      isExpanded.value ||
      isAnswering.value ||
      !!input.value.trim()
    )
  })

  // Only show on specific pages
  const enabledPages = [
    '/dashboard',
    '/activities',
    '/nutrition',
    '/performance',
    '/fitness',
    '/plan'
  ]

  watch(
    () => route.path,
    (path) => {
      isVisible.value =
        enabledPages.some((p) => path === p || path.startsWith(p + '/')) && path !== '/chat'
    },
    { immediate: true }
  )

  // Auto-scroll logic
  watch(
    () => {
      const msgs = chatMessages.value
      const last = msgs.at(-1)
      const parts = last?.parts || []
      const lastPart = parts.at(-1) as any
      return `${msgs.length}:${parts.length}:${typeof lastPart?.text === 'string' ? lastPart.text.length : 0}`
    },
    () => {
      nextTick(() => {
        if (scrollContainer.value) {
          scrollContainer.value.scrollTop = scrollContainer.value.scrollHeight
        }
      })
    }
  )

  async function closeChat() {
    isExpanded.value = false
    if (closeTimer) clearTimeout(closeTimer)
    // Reset state so the next interaction starts a fresh room
    closeTimer = setTimeout(() => {
      closeTimer = null
      resetChat()
    }, 500) // Wait for transition to finish
  }

  /** Ends a close that still waits for its transition, so it can't discard what comes next. */
  function finishClosing() {
    if (!closeTimer) return
    clearTimeout(closeTimer)
    closeTimer = null
    resetChat()
  }

  onBeforeUnmount(() => {
    if (hoverTimeout) {
      clearTimeout(hoverTimeout)
      hoverTimeout = null
    }
    if (closeTimer) {
      clearTimeout(closeTimer)
      closeTimer = null
    }
  })

  function toggleExpand() {
    finishClosing()
    if (chatMessages.value.length > 0) {
      isExpanded.value = !isExpanded.value
    }
  }

  async function handleSubmit() {
    const text = input.value.trim()
    if (!text) return
    finishClosing()
    if (isAnswering.value) return

    input.value = ''
    isExpanded.value = true

    try {
      await sendQuestion(text)
      refreshRuns()
    } catch (e: any) {
      console.error('[QuickCapture] Error:', e)
      input.value = [text, input.value].filter(Boolean).join(' ')
      toast.add({
        title: t.value('quick_capture_error_title'),
        description: errorText(e) || t.value('quick_capture_error_desc'),
        color: 'error'
      })
      if (chatMessages.value.length === 0) isExpanded.value = false
    }
  }
</script>
