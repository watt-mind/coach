<template>
  <aside
    :aria-label="$t({ key: 'quick_capture', ns: 'a11y' })"
    :inert="!isVisible"
    class="fixed z-40 max-xl:hidden transition-[width,opacity,transform,bottom,border-radius] ease-[cubic-bezier(0.4,0,0.2,1)] flex flex-col items-end max-w-2xl"
    :class="[
      !isVisible ? 'opacity-0 translate-y-10 pointer-events-none' : 'opacity-100 translate-y-0',
      shouldBeWide
        ? 'w-[calc(100%-2rem)] sm:w-full duration-700 delay-0'
        : 'w-11 duration-700 delay-300',
      isMobile && (isExpanded || isFocused)
        ? 'bottom-0 right-0 w-full max-w-full px-0'
        : 'right-2 bottom-4'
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
        class="w-full mb-4 bg-default border border-default overflow-hidden flex flex-col ring-1 ring-black/5 dark:ring-white/10 origin-bottom transition-[max-height,border-radius] duration-500"
        :class="[isMobile ? 'mb-0 rounded-t-xl border-b-0' : 'rounded-xl']"
        :style="{ maxHeight: chatMaxHeight }"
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
              to="/chat"
              :label="t('quick_capture_full_chat')"
              icon="i-ph-arrows-out-bold"
              color="neutral"
              variant="ghost"
              size="xs"
              class="font-semibold"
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
          <div v-if="loadingMessages" class="flex justify-center py-12">
            <UIcon name="i-ph-circle-notch-bold" class="w-6 h-6 animate-spin text-muted" />
          </div>

          <template v-else>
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
                <ChatMessageContent
                  :message="message"
                  :show-charts="true"
                  :show-approvals="false"
                />
              </div>
            </div>

            <!-- Typing Indicator -->

            <div
              v-if="chatStatus === 'streaming'"
              class="flex items-center gap-2 text-xs text-muted font-medium px-2"
            >
              <UIcon name="i-ph-dots-three-bold" class="w-4 h-4 animate-pulse" />
              {{ t('quick_capture_thinking') }}
            </div>
          </template>
        </div>
      </div>
    </Transition>

    <div class="sr-only" aria-live="polite">{{ answerAnnouncement }}</div>

    <!-- Animated Pill / Input Container -->
    <div
      class="w-full bg-default backdrop-blur-xl border border-default p-1.5 shadow-lg transition-all duration-700 ease-[cubic-bezier(0.4,0,0.2,1)] relative group overflow-hidden h-11"
      :class="[
        shouldBeWide ? '' : 'cursor-pointer hover:bg-default',
        isMobile && (isExpanded || isFocused)
          ? 'rounded-none border-x-0 border-b-0'
          : 'rounded-full'
      ]"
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
          :loading="chatStatus === 'streaming'"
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
                class="rounded-xl px-2.5 sm:px-4 font-semibold"
                :loading="chatStatus === 'streaming'"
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
  import { Chat } from '@ai-sdk/vue'
  import { DefaultChatTransport } from 'ai'
  import { useBreakpoints, breakpointsTailwind, useEventListener } from '@vueuse/core'

  const { t } = useTranslate('common')
  const breakpoints = useBreakpoints(breakpointsTailwind)
  const isMobile = breakpoints.smaller('sm')

  const viewportHeight = ref(
    typeof window !== 'undefined' ? window.visualViewport?.height || window.innerHeight : 0
  )

  if (import.meta.client && typeof window !== 'undefined' && window.visualViewport) {
    useEventListener(window.visualViewport, 'resize', () => {
      viewportHeight.value = window.visualViewport?.height || window.innerHeight
    })
  }

  const chatMaxHeight = computed(() => {
    if (!isMobile.value) return '60vh'
    // On mobile, leave some space for the input and status bar
    const height = (viewportHeight.value || (import.meta.client ? window.innerHeight : 800)) - 100
    return `${height}px`
  })

  const input = ref('')
  const isVisible = ref(false)
  const isExpanded = ref(false)
  const isHovered = ref(false)
  const isFocused = ref(false)
  const currentRoomId = ref('')
  const loadingMessages = ref(false)
  const scrollContainer = ref<HTMLElement | null>(null)

  const route = useRoute()
  const toast = useToast()
  const { refresh: refreshRuns } = useUserRuns()

  // Sticky Hover Logic
  let hoverTimeout: any = null
  function onMouseEnter() {
    if (hoverTimeout) clearTimeout(hoverTimeout)
    isHovered.value = true
  }
  function onMouseLeave() {
    hoverTimeout = setTimeout(() => {
      isHovered.value = false
    }, 3000) // Keep it expanded for 3s after mouse leaves
  }

  // Initialize Chat class (shallowRef to avoid interfering with internal SDK reactivity)
  const chatInstance = shallowRef<any>(null)
  const chatMessages = computed(() => chatInstance.value?.messages || [])
  const chatStatus = computed(() => chatInstance.value?.status || 'idle')

  // Screen readers get a new answer once, when it is complete, not while it streams.
  const answerAnnouncement = ref('')
  watch(chatStatus, (status, previous) => {
    if (status === 'submitted' || status === 'streaming') {
      answerAnnouncement.value = ''
      return
    }
    if (status !== 'ready' || (previous !== 'submitted' && previous !== 'streaming')) return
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
      chatStatus.value === 'streaming' ||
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
    () => chatMessages.value,
    () => {
      nextTick(() => {
        if (scrollContainer.value) {
          scrollContainer.value.scrollTop = scrollContainer.value.scrollHeight
        }
      })
    },
    { deep: true }
  )

  async function closeChat() {
    isExpanded.value = false
    // Reset state so the next interaction starts a fresh room
    setTimeout(() => {
      currentRoomId.value = ''
      chatInstance.value = null
    }, 500) // Wait for transition to finish
  }

  function toggleExpand() {
    if (chatMessages.value.length > 0) {
      isExpanded.value = !isExpanded.value
    }
  }

  async function handleSubmit() {
    if (!input.value.trim() || chatStatus.value === 'streaming') return

    const text = input.value
    input.value = ''

    if (!isExpanded.value) {
      isExpanded.value = true
    }

    try {
      // 1. Create a room if we don't have one for this "session"
      if (!currentRoomId.value) {
        loadingMessages.value = true
        const room = await $fetch<{ roomId: string }, string & {}>('/api/chat/rooms', {
          method: 'POST'
        })
        currentRoomId.value = room.roomId

        // 2. Initialize Chat SDK
        chatInstance.value = new Chat({
          transport: new DefaultChatTransport({
            api: '/api/chat/messages',
            body: () => ({
              roomId: currentRoomId.value
            })
          }),
          onFinish: () => {
            refreshRuns()
          },
          onError: (err) => {
            console.error('[QuickCapture] Chat Error:', err)
          }
        })
        loadingMessages.value = false
      }

      // 3. Send message
      chatInstance.value.sendMessage({
        text
      })
    } catch (e: any) {
      console.error('[QuickCapture] Error:', e)
      toast.add({
        title: t.value('quick_capture_error_title'),
        description: t.value('quick_capture_error_desc'),
        color: 'error'
      })
      isExpanded.value = false
    }
  }
</script>
