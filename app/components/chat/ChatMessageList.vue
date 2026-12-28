<script setup lang="ts">
  import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
  import { useTranslate } from '@tolgee/vue'
  import ChatMessageContent from '~/components/chat/ChatMessageContent.vue'
  import ChatWelcomeTips from '~/components/chat/ChatWelcomeTips.vue'
  import {
    buildChatScrollSignature,
    showFailedTurns,
    isNearBottom,
    shouldHideAssistantBubble,
    shouldShowAssistantStatusRow
  } from '~/utils/chat-message-state'

  const { errorText, serverText } = useServerMessage()

  const props = defineProps<{
    messages: any[]
    status: any
    loading: boolean
    loadError?: string | null
    canEditMessages?: boolean
    editingMessageId?: string | null
    editingContent?: string
    savingEditedMessage?: boolean
    restartingTurnId?: string | null
  }>()

  const emit = defineEmits([
    'tool-approval',
    'edit-message',
    'update:editing-content',
    'save-edit',
    'cancel-edit',
    'resume-turn',
    'retry-turn',
    'remember-message',
    'forget-message',
    'retry-load',
    'image-error'
  ])
  const toast = useToast()
  const { showQuotaPaywall } = useQuotaPaywall()
  const { loadVoiceSettings, updateCachedVoiceSettings } = useChatVoiceSettings()
  const { t } = useTranslate('chat')
  const messageListRef = ref<HTMLElement | null>(null)
  let listActive = true
  const bottomAnchorRef = ref<HTMLElement | null>(null)
  const isTouchDevice = ref(false)
  const revealedActionsMessageId = ref<string | null>(null)
  const ttsLoadingMessageId = ref<string | null>(null)
  const ttsPlayingMessageId = ref<string | null>(null)
  const isVoiceSettingsOpen = ref(false)
  const hasVoiceSettingsOpened = useOpenedOnce(isVoiceSettingsOpen)
  const defaultVoicePreset = ref<'coach' | 'calm' | 'direct' | 'energetic'>('coach')
  const geminiVoiceName = ref<
    | 'Zephyr'
    | 'Puck'
    | 'Charon'
    | 'Kore'
    | 'Fenrir'
    | 'Leda'
    | 'Orus'
    | 'Aoede'
    | 'Callirrhoe'
    | 'Autonoe'
    | 'Enceladus'
    | 'Iapetus'
    | 'Umbriel'
    | 'Algieba'
    | 'Despina'
    | 'Erinome'
    | 'Algenib'
    | 'Rasalgethi'
    | 'Laomedeia'
    | 'Achernar'
    | 'Alnilam'
    | 'Schedar'
    | 'Gacrux'
    | 'Pulcherrima'
    | 'Achird'
    | 'Zubenelgenubi'
    | 'Vindemiatrix'
    | 'Sadachbia'
    | 'Sadaltager'
    | 'Sulafat'
  >('Kore')
  const voiceSpeed = ref<'slow' | 'normal' | 'fast'>('normal')
  const autoReadMessages = ref(false)
  const didHydrateTtsPrefs = ref(false)
  const pendingAutoReadMessageKey = ref<string | null>(null)
  const lastHandledAssistantMessageKey = ref<string | null>(null)
  let touchMediaQuery: MediaQueryList | null = null
  let activeAudio: HTMLAudioElement | null = null
  let activeAudioUrl: string | null = null
  let activeTtsRequestId = 0
  let activeTtsAbortController: AbortController | null = null
  let saveTtsSettingsTimeout: ReturnType<typeof setTimeout> | null = null

  type ChatMessageMetadata = {
    turnStatus?: string
    turnFailureReason?: string
    turnId?: string
    toolCalls?: any[]
    toolResults?: any[]
  }

  const ttsPresets = [
    {
      key: 'coach',
      label: 'voice_style_coach',
      icon: 'i-ph-speaker-high-bold',
      description: 'Confident, supportive, steady.'
    },
    {
      key: 'calm',
      label: 'voice_style_calm',
      icon: 'i-ph-heart-bold',
      description: 'Warm, relaxed, reassuring.'
    },
    {
      key: 'direct',
      label: 'voice_style_direct',
      icon: 'i-ph-target-bold',
      description: 'Concise, clear, matter-of-fact.'
    },
    {
      key: 'energetic',
      label: 'voice_style_energetic',
      icon: 'i-ph-fire-bold',
      description: 'Upbeat, lively, motivating.'
    }
  ] as const
  type TtsPresetKey = (typeof ttsPresets)[number]['key']
  const geminiVoices = [
    { name: 'Zephyr', descriptor: 'Bright' },
    { name: 'Puck', descriptor: 'Upbeat' },
    { name: 'Charon', descriptor: 'Informative' },
    { name: 'Kore', descriptor: 'Firm' },
    { name: 'Fenrir', descriptor: 'Excitable' },
    { name: 'Leda', descriptor: 'Youthful' },
    { name: 'Orus', descriptor: 'Firm' },
    { name: 'Aoede', descriptor: 'Breezy' },
    { name: 'Callirrhoe', descriptor: 'Easy-going' },
    { name: 'Autonoe', descriptor: 'Bright' },
    { name: 'Enceladus', descriptor: 'Breathy' },
    { name: 'Iapetus', descriptor: 'Clear' },
    { name: 'Umbriel', descriptor: 'Easy-going' },
    { name: 'Algieba', descriptor: 'Smooth' },
    { name: 'Despina', descriptor: 'Smooth' },
    { name: 'Erinome', descriptor: 'Clear' },
    { name: 'Algenib', descriptor: 'Gravelly' },
    { name: 'Rasalgethi', descriptor: 'Informative' },
    { name: 'Laomedeia', descriptor: 'Upbeat' },
    { name: 'Achernar', descriptor: 'Soft' },
    { name: 'Alnilam', descriptor: 'Firm' },
    { name: 'Schedar', descriptor: 'Even' },
    { name: 'Gacrux', descriptor: 'Mature' },
    { name: 'Pulcherrima', descriptor: 'Forward' },
    { name: 'Achird', descriptor: 'Friendly' },
    { name: 'Zubenelgenubi', descriptor: 'Casual' },
    { name: 'Vindemiatrix', descriptor: 'Gentle' },
    { name: 'Sadachbia', descriptor: 'Lively' },
    { name: 'Sadaltager', descriptor: 'Knowledgeable' },
    { name: 'Sulafat', descriptor: 'Warm' }
  ] as const
  type GeminiVoiceName = (typeof geminiVoices)[number]['name']
  const speedOptions = [
    { key: 'slow', label: 'Slower', description: 'More relaxed pacing.' },
    { key: 'normal', label: 'Normal', description: 'Balanced pacing.' },
    { key: 'fast', label: 'Faster', description: 'More compact delivery.' }
  ] as const
  type TtsSpeedKey = (typeof speedOptions)[number]['key']

  // Filter out tool messages (responses) as they are internal state or handled via UI
  const filteredMessages = computed(() => {
    return showFailedTurns(props.messages).filter((m) => m.role !== 'tool')
  })
  const latestSpeakableAssistantMessage = computed(() => {
    for (let index = filteredMessages.value.length - 1; index >= 0; index -= 1) {
      const message = filteredMessages.value[index]
      if (message?.role === 'assistant' && getSpeakableText(message)) {
        return message
      }
    }

    return null
  })
  const selectedVoicePreset = computed(
    () => ttsPresets.find((preset) => preset.key === defaultVoicePreset.value) || ttsPresets[0]
  )
  const selectedGeminiVoice = computed(
    () => geminiVoices.find((voice) => voice.name === geminiVoiceName.value) || geminiVoices[0]
  )
  const geminiVoiceItems = computed(() =>
    geminiVoices.map((voice) => ({
      ...voice,
      label: `${voice.name} (${voice.descriptor})`
    }))
  )

  const handleToolApproval = (response: any) => {
    emit('tool-approval', response)
  }

  const handleEditMessage = (message: any) => {
    emit('edit-message', message)
  }

  const updateEditingContent = (value: string) => {
    emit('update:editing-content', value)
  }

  const saveEdit = () => {
    emit('save-edit')
  }

  const cancelEdit = () => {
    emit('cancel-edit')
  }

  const isEditingMessage = (message: any) => props.editingMessageId === message?.id
  const isActionsVisible = (message: any) =>
    !!message?.id && (isTouchDevice.value ? revealedActionsMessageId.value === message.id : true)
  const normalizedStatus = computed(() =>
    typeof props.status === 'string' ? props.status : String(props.status || '')
  )
  const showTypingIndicator = computed(() => normalizedStatus.value === 'streaming')
  // Screen readers get a new answer once, when it is complete, not while it streams.
  const answerAnnouncement = ref('')
  let answerBeforeTurn = ''
  const latestAnswerText = () => getSpeakableText(latestSpeakableAssistantMessage.value)
  watch(normalizedStatus, (status, previous) => {
    const busy = (value?: string) => value === 'submitted' || value === 'streaming'
    if (busy(status)) {
      if (!busy(previous)) answerBeforeTurn = latestAnswerText()
      answerAnnouncement.value = ''
      return
    }
    const text = latestAnswerText()
    if (status === 'ready' && busy(previous) && text && text !== answerBeforeTurn) {
      answerAnnouncement.value = `${t.value({ key: 'answer_ready', ns: 'a11y' })}: ${text}`
    }
  })
  const scrollSignature = computed(() =>
    buildChatScrollSignature(
      filteredMessages.value,
      normalizedStatus.value,
      showTypingIndicator.value
    )
  )
  // Someone who scrolled up is reading: new text must not pull them down.
  let followsBottom = true
  let lastScrollTop = 0
  const handleScroll = () => {
    const list = messageListRef.value
    if (!list) return
    if (isNearBottom(list)) followsBottom = true
    else if (list.scrollTop < lastScrollTop) followsBottom = false
    lastScrollTop = list.scrollTop
  }
  const latestUserMessageId = computed(
    () => filteredMessages.value.findLast((message: any) => message?.role === 'user')?.id
  )
  watch(latestUserMessageId, () => {
    followsBottom = true
  })
  const scrollToBottom = async (behavior: ScrollBehavior = 'smooth') => {
    await nextTick()
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
    if (messageListRef.value) {
      messageListRef.value.scrollTo({
        top: messageListRef.value.scrollHeight,
        behavior
      })
    }
    bottomAnchorRef.value?.scrollIntoView({
      block: 'end',
      behavior
    })
  }
  const getTurnStatusLabel = (status?: string) => {
    switch (status) {
      case 'INTERRUPTED':
        return t.value('msg_status_interrupted')
      case 'FAILED':
        return t.value('msg_status_failed')
      default:
        return ''
    }
  }
  const getTurnStatusColor = (status?: string) => {
    switch (status) {
      case 'INTERRUPTED':
      case 'FAILED':
        return 'error'
      case 'COMPLETED':
        return 'success'
      default:
        return 'neutral'
    }
  }
  const getMessageMetadata = (message: any): ChatMessageMetadata => {
    const metadata = message?.metadata
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return {}
    return metadata as ChatMessageMetadata
  }
  const getMessageTurnStatus = (message: any) => getMessageMetadata(message).turnStatus
  const getMessageTurnFailureReason = (message: any) =>
    getMessageMetadata(message).turnFailureReason
  const getMessageTurnId = (message: any) => getMessageMetadata(message).turnId
  const skillIndicators = {
    support: {
      label: 'skill_support',
      icon: 'i-ph-lifebuoy-bold',
      tooltip: 'skill_support_tooltip'
    },
    planning_read: {
      label: 'skill_planning',
      icon: 'i-ph-calendar-dots-bold',
      tooltip: 'skill_planning_tooltip'
    },
    planning_write: {
      label: 'skill_planning_write',
      icon: 'i-ph-calendar-dots-bold',
      tooltip: 'skill_planning_write_tooltip'
    },
    workout_read: {
      label: 'skill_workouts',
      icon: 'i-ph-person-simple-bike-bold',
      tooltip: 'skill_workouts_tooltip'
    },
    workout_update: {
      label: 'skill_workout_update',
      icon: 'i-ph-note-pencil-bold',
      tooltip: 'skill_workout_update_tooltip'
    },
    profile: {
      label: 'skill_profile',
      icon: 'i-ph-user-circle-bold',
      tooltip: 'skill_profile_tooltip'
    },
    availability: {
      label: 'skill_availability',
      icon: 'i-ph-clock-bold',
      tooltip: 'skill_availability_tooltip'
    },
    recommendations: {
      label: 'skill_recommendations',
      icon: 'i-ph-sparkle-bold',
      tooltip: 'skill_recommendations_tooltip'
    },
    wellness: {
      label: 'skill_wellness',
      icon: 'i-ph-heart-bold',
      tooltip: 'skill_wellness_tooltip'
    },
    analysis: {
      label: 'skill_analysis',
      icon: 'i-ph-chart-bar-bold',
      tooltip: 'skill_analysis_tooltip'
    },
    nutrition: {
      label: 'skill_nutrition',
      icon: 'i-ph-flask-bold',
      tooltip: 'skill_nutrition_tooltip'
    }
  } as const

  const getSkillIndicators = (message: any) => {
    if (message?.role !== 'assistant') return []

    const selection = message?.metadata?.skillSelection
    if (!selection?.useTools) return []

    const skillIds = Array.isArray(selection?.skillIds)
      ? selection.skillIds.filter((skillId: string) => skillId !== 'general_chat')
      : []

    if (!skillIds.length) return []

    const selectedToolNames = Array.isArray(selection?.selectedToolNames)
      ? selection.selectedToolNames.filter(Boolean)
      : []

    const sourceLabel =
      selection?.source === 'continuation'
        ? ` ${t.value('skill_continued')}`
        : selection?.source === 'router'
          ? ` ${t.value('skill_routed')}`
          : ''

    return skillIds.map((skillId: string, index: number) => {
      const indicator = skillIndicators[skillId as keyof typeof skillIndicators] || {
        label: 'skill_tools',
        icon: 'i-ph-wrench-bold',
        tooltip: 'skill_tools_tooltip'
      }

      // Append tool names and source info only to the first indicator to avoid repetition
      const extraInfo =
        index === 0
          ? sourceLabel +
            (selectedToolNames.length
              ? ` ${t.value('skill_tool_names', { names: selectedToolNames.join(', ') })}`
              : '')
          : ''

      return {
        ...indicator,
        label: t.value(indicator.label),
        tooltip: t.value(indicator.tooltip) + extraInfo
      }
    })
  }
  const canShowTurnStatus = (message: any) => shouldShowAssistantStatusRow(message)
  const isQueuedUserMessage = (message: any) =>
    message?.role === 'user' && message?.metadata?.localQueueState === 'QUEUED'
  const isFailedQueuedUserMessage = (message: any) =>
    message?.role === 'user' && message?.metadata?.localQueueState === 'FAILED'
  const resumeTurn = (turnId?: string) => {
    if (!turnId) return
    emit('resume-turn', turnId)
  }
  const retryTurn = (turnId?: string) => {
    if (!turnId) return
    emit('retry-turn', turnId)
  }

  const editorRows = () => {
    const text = props.editingContent || ''
    const lines = text.split('\n').length
    return Math.min(10, Math.max(3, lines))
  }

  const updateTouchMode = () => {
    if (!import.meta.client) return
    isTouchDevice.value = window.matchMedia('(hover: none), (pointer: coarse)').matches
    if (!isTouchDevice.value) revealedActionsMessageId.value = null
  }

  const stopPlayback = () => {
    activeTtsRequestId += 1
    activeTtsAbortController?.abort()
    activeTtsAbortController = null

    if (activeAudio) {
      activeAudio.pause()
      activeAudio = null
    }

    if (activeAudioUrl && import.meta.client) {
      URL.revokeObjectURL(activeAudioUrl)
      activeAudioUrl = null
    }

    ttsPlayingMessageId.value = null
    ttsLoadingMessageId.value = null
  }

  const normalizeSpeechText = (value: string) => {
    return value
      .replace(/```[\s\S]*?```/g, ' code block omitted. ')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '$1')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/^\s*[-*+]\s+/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  }

  const getSpeakableText = (message: any) => {
    // A notice of the app is not an answer: nothing to read aloud or to remember.
    if (message?.metadata?.systemNotice) return ''
    const parts = message?.parts?.length
      ? message.parts
      : typeof message?.content === 'string'
        ? [{ type: 'text', text: message.content }]
        : []

    const text = parts
      .filter((part: any) => part?.type === 'text' && typeof part.text === 'string')
      .map((part: any) => part.text.trim())
      .filter(Boolean)
      .join('\n\n')

    return normalizeSpeechText(text)
  }

  const canSpeakMessage = (message: any) => {
    return message?.role === 'assistant' && !!getSpeakableText(message)
  }

  const getMessageTtsKey = (message: any) => {
    return String(message?.id || message?.createdAt || getSpeakableText(message).slice(0, 120))
  }

  const isTtsLoading = (message: any) => ttsLoadingMessageId.value === getMessageTtsKey(message)
  const isTtsPlaying = (message: any) => ttsPlayingMessageId.value === getMessageTtsKey(message)

  const playAssistantMessage = async (
    message: any,
    preset: TtsPresetKey = defaultVoicePreset.value,
    speed: TtsSpeedKey = voiceSpeed.value
  ) => {
    if (!import.meta.client) return

    if (isTtsPlaying(message)) {
      stopPlayback()
      return
    }

    const text = getSpeakableText(message)
    if (!text) return

    const messageKey = getMessageTtsKey(message)
    stopPlayback()
    ttsLoadingMessageId.value = messageKey
    const requestId = activeTtsRequestId
    const abortController = new AbortController()
    activeTtsAbortController = abortController

    try {
      const audioBlob = await ($fetch as any)('/api/chat/tts', {
        method: 'POST',
        body: {
          text,
          preset,
          voiceName: geminiVoiceName.value,
          speed,
          messageId: typeof message?.id === 'string' ? message.id : undefined
        },
        signal: abortController.signal,
        responseType: 'blob'
      })

      if (requestId !== activeTtsRequestId || abortController.signal.aborted) {
        return
      }

      const audio = new Audio(URL.createObjectURL(audioBlob as any))
      activeAudio = audio
      activeAudioUrl = audio.src
      ttsPlayingMessageId.value = messageKey

      audio.addEventListener(
        'ended',
        () => {
          stopPlayback()
        },
        { once: true }
      )
      audio.addEventListener(
        'error',
        () => {
          stopPlayback()
          toast.add({
            title: t.value('msg_audio_failed'),
            description: t.value('msg_audio_failed_desc'),
            color: 'error'
          })
        },
        { once: true }
      )

      await audio.play()
    } catch (error: any) {
      if (abortController.signal.aborted) {
        return
      }

      stopPlayback()
      if ((error?.statusCode ?? error?.status) === 429) {
        await showQuotaPaywall({ operation: 'chat_tts', reason: 'quota_exceeded' })
        return
      }
      toast.add({
        title: t.value('msg_speech_failed'),
        description: errorText(error) || t.value('msg_speech_failed_desc'),
        color: 'error'
      })
    } finally {
      if (activeTtsAbortController === abortController) {
        activeTtsAbortController = null
      }
      if (ttsLoadingMessageId.value === messageKey) {
        ttsLoadingMessageId.value = null
      }
    }
  }

  const openVoiceSettings = () => {
    isVoiceSettingsOpen.value = true
  }

  const saveTtsSettings = async () => {
    if (!didHydrateTtsPrefs.value) return

    try {
      const payload = {
        aiTtsStyle: defaultVoicePreset.value,
        aiTtsVoiceName: geminiVoiceName.value,
        aiTtsSpeed: voiceSpeed.value,
        aiTtsAutoReadMessages: autoReadMessages.value
      }
      await ($fetch as any)('/api/settings/ai', {
        method: 'POST',
        body: payload
      })
      updateCachedVoiceSettings(payload)
    } catch (error: any) {
      toast.add({
        title: t.value('msg_voice_save_failed'),
        description: errorText(error) || t.value('msg_voice_save_failed_desc'),
        color: 'error'
      })
    }
  }

  const queueSaveTtsSettings = () => {
    if (saveTtsSettingsTimeout) {
      clearTimeout(saveTtsSettingsTimeout)
    }

    saveTtsSettingsTimeout = setTimeout(() => {
      void saveTtsSettings()
    }, 250)
  }

  const getTtsMenuItems = (message: any) => [
    [
      {
        label: t.value('msg_read_new'),
        type: 'checkbox' as const,
        checked: autoReadMessages.value,
        disabled: isTtsLoading(message),
        onUpdateChecked: (checked: boolean) => {
          autoReadMessages.value = !!checked
        }
      }
    ],
    [
      {
        label: t.value('msg_voice_settings'),
        icon: 'i-ph-sliders-horizontal-bold',
        disabled: isTtsLoading(message),
        onSelect: () => openVoiceSettings()
      }
    ]
  ]

  const handleMessageTap = (message: any) => {
    if (
      !isTouchDevice.value ||
      !props.canEditMessages ||
      !message ||
      message.role !== 'user' ||
      isEditingMessage(message)
    )
      return

    revealedActionsMessageId.value =
      revealedActionsMessageId.value === message.id ? null : message.id
  }

  const handleDocumentPointerDown = (event: Event) => {
    if (!isTouchDevice.value) return
    if (!messageListRef.value) return
    if (messageListRef.value.contains(event.target as Node)) return
    revealedActionsMessageId.value = null
  }

  onMounted(() => {
    if (!import.meta.client) return
    updateTouchMode()
    touchMediaQuery = window.matchMedia('(hover: none), (pointer: coarse)')
    touchMediaQuery.addEventListener('change', updateTouchMode)
    document.addEventListener('pointerdown', handleDocumentPointerDown, { capture: true })

    lastHandledAssistantMessageKey.value = latestSpeakableAssistantMessage.value
      ? getMessageTtsKey(latestSpeakableAssistantMessage.value)
      : null

    void (async () => {
      try {
        const settings = (await loadVoiceSettings()) as {
          aiTtsStyle?: TtsPresetKey
          aiTtsVoiceName?: GeminiVoiceName
          aiTtsSpeed?: TtsSpeedKey
          aiTtsAutoReadMessages?: boolean
        } | null

        if (
          settings?.aiTtsStyle &&
          ttsPresets.some((preset) => preset.key === settings.aiTtsStyle)
        ) {
          defaultVoicePreset.value = settings.aiTtsStyle
        }
        if (
          settings?.aiTtsVoiceName &&
          geminiVoices.some((voice) => voice.name === settings.aiTtsVoiceName)
        ) {
          geminiVoiceName.value = settings.aiTtsVoiceName
        }
        if (
          settings?.aiTtsSpeed &&
          speedOptions.some((option) => option.key === settings.aiTtsSpeed)
        ) {
          voiceSpeed.value = settings.aiTtsSpeed
        }
        if (typeof settings?.aiTtsAutoReadMessages === 'boolean') {
          autoReadMessages.value = settings.aiTtsAutoReadMessages
        }
      } catch (error) {
        console.error('[Chat TTS] Failed to load voice settings:', error)
      } finally {
        if (listActive) {
          didHydrateTtsPrefs.value = true
        }
      }
    })()

    if (listActive) {
      void scrollToBottom('auto')
    }
  })

  onBeforeUnmount(() => {
    if (!import.meta.client) return
    listActive = false
    if (streamingScrollRaf !== null) {
      cancelAnimationFrame(streamingScrollRaf)
      streamingScrollRaf = null
    }
    heightObserver?.disconnect()
    touchMediaQuery?.removeEventListener('change', updateTouchMode)
    document.removeEventListener('pointerdown', handleDocumentPointerDown, { capture: true })
    if (saveTtsSettingsTimeout) {
      clearTimeout(saveTtsSettingsTimeout)
      saveTtsSettingsTimeout = null
    }
    stopPlayback()
  })

  watch(
    () => props.editingMessageId,
    () => {
      revealedActionsMessageId.value = null
    }
  )

  watch([defaultVoicePreset, geminiVoiceName, voiceSpeed, autoReadMessages], () => {
    if (!import.meta.client || !didHydrateTtsPrefs.value) return
    queueSaveTtsSettings()
  })

  watch(
    latestSpeakableAssistantMessage,
    (message) => {
      if (!didHydrateTtsPrefs.value || !message) return

      const messageKey = getMessageTtsKey(message)
      if (messageKey === lastHandledAssistantMessageKey.value) return

      lastHandledAssistantMessageKey.value = messageKey
      pendingAutoReadMessageKey.value = autoReadMessages.value ? messageKey : null
    },
    { immediate: false }
  )

  watch(
    [() => props.status, latestSpeakableAssistantMessage, autoReadMessages],
    ([status, message, autoRead]) => {
      if (!didHydrateTtsPrefs.value || !autoRead || !message) return

      const messageKey = getMessageTtsKey(message)
      if (pendingAutoReadMessageKey.value !== messageKey) return

      const normalizedStatus = typeof status === 'string' ? status : ''
      if (normalizedStatus === 'submitted' || normalizedStatus === 'streaming') return

      pendingAutoReadMessageKey.value = null
      void playAssistantMessage(message, defaultVoicePreset.value, voiceSpeed.value)
    }
  )

  let streamingScrollRaf: number | null = null
  const scheduleStreamingScroll = () => {
    if (streamingScrollRaf !== null) return
    streamingScrollRaf = requestAnimationFrame(() => {
      streamingScrollRaf = null
      if (messageListRef.value && followsBottom) {
        messageListRef.value.scrollTop = messageListRef.value.scrollHeight
      }
    })
  }

  watch(
    scrollSignature,
    async (nextSignature, previousSignature) => {
      if (!import.meta.client) return
      if (!previousSignature) {
        await scrollToBottom('auto')
        return
      }

      if (!followsBottom) return
      if (props.status === 'streaming' || props.status === 'submitted') {
        scheduleStreamingScroll()
        return
      }

      await scrollToBottom('smooth')
    },
    { flush: 'post' }
  )

  // An opened chat starts at its end. Its messages get their full height only after they are shown.
  const SETTLING_MS = 3000
  let openedAt = 0
  let heightObserver: ResizeObserver | null = null
  watch(
    [() => props.loading, bottomAnchorRef],
    ([loading, anchor], [wasLoading]) => {
      if (wasLoading && !loading) {
        openedAt = Date.now()
        followsBottom = true
      }
      heightObserver?.disconnect()
      const content = anchor?.previousElementSibling
      if (loading || !content) return
      heightObserver ??= new ResizeObserver(() => {
        const list = messageListRef.value
        if (!list || !followsBottom || Date.now() - openedAt > SETTLING_MS) return
        list.scrollTop = list.scrollHeight
      })
      heightObserver.observe(content)
    },
    { flush: 'post' }
  )

  const copyMessage = async (message: any) => {
    if (!import.meta.client) return
    const text = typeof message?.content === 'string' ? message.content.trim() : ''
    if (!text) return

    await navigator.clipboard.writeText(text)
    toast.add({
      title: t.value('toast_copied'),
      description: t.value('msg_copied_desc'),
      color: 'success'
    })
  }

  const getMessageActionText = (message: any) => {
    if (message?.role === 'assistant') {
      return getSpeakableText(message)
    }

    if (typeof message?.content === 'string') {
      return message.content.trim()
    }

    return ''
  }

  const rememberMessage = (message: any) => {
    const text = getMessageActionText(message)
    if (!text) return
    emit('remember-message', { message, text })
  }

  const forgetMessage = (message: any) => {
    const text = getMessageActionText(message)
    if (!text) return
    emit('forget-message', { message, text })
  }
</script>

<template>
  <div ref="messageListRef" class="flex-1 overflow-y-auto" @scroll.passive="handleScroll">
    <div class="sr-only" aria-live="polite">{{ answerAnnouncement }}</div>
    <UContainer class="h-full max-w-[47.5rem]">
      <div v-if="loading" class="space-y-6 py-8">
        <div v-for="i in 3" :key="i" class="flex flex-col space-y-4">
          <div class="flex items-start gap-3">
            <USkeleton class="h-8 w-8 rounded-full" />
            <USkeleton class="h-16 w-1/2 rounded-xl" />
          </div>
          <div class="flex items-start justify-end gap-3">
            <USkeleton class="h-16 w-1/2 rounded-xl" />
            <USkeleton class="h-8 w-8 rounded-full" />
          </div>
        </div>
      </div>

      <div v-else-if="loadError" class="text-center py-24 px-4">
        <UIcon name="i-ph-warning-bold" class="w-12 h-12 text-error mx-auto" />
        <h3 class="text-base font-semibold text-highlighted mt-4">
          {{ t('msg_load_error_title') }}
        </h3>
        <p class="text-sm text-muted mt-2">
          {{ loadError }}
        </p>
        <UButton
          color="neutral"
          variant="outline"
          class="mt-4"
          @click="
            () => {
              void emit('retry-load')
            }
          "
        >
          {{ t('msg_retry') }}
        </UButton>
      </div>

      <ChatWelcomeTips v-else-if="filteredMessages.length === 0" />

      <div v-else class="h-full flex flex-col">
        <UChatMessages
          aria-live="off"
          :messages="filteredMessages"
          :status="status"
          :user="{
            side: 'right',
            variant: 'soft',
            ui: {
              root: '[content-visibility:auto] [contain-intrinsic-size:auto_96px]',
              content: 'min-h-0 bg-transparent p-0 text-highlighted shadow-none',
              container:
                'relative w-fit flex items-center ltr:justify-end ms-auto max-w-[75%] gap-2 !pb-0',
              actions:
                'absolute right-0 top-0 z-20 flex items-center justify-end gap-1 opacity-100 transition-opacity sm:right-full sm:mr-1 sm:top-1/2 sm:-translate-y-1/2 sm:opacity-0 sm:group-hover/message:opacity-100'
            }
          }"
          :assistant="{
            side: 'left',
            variant: 'naked',
            ui: {
              root: '[content-visibility:auto] [contain-intrinsic-size:auto_96px]',
              content: 'rounded-[1.2rem] px-4 py-3',
              container: 'relative flex items-start rtl:justify-end !pb-0',
              actions:
                'absolute right-0 top-0 z-20 flex items-center gap-1 opacity-100 transition-opacity sm:left-full sm:right-auto sm:ml-1 sm:top-1/2 sm:-translate-y-1/2 sm:opacity-0 sm:group-hover/message:opacity-100'
            }
          }"
        >
          <template #content="{ message }">
            <div v-if="message.role === 'user' && isEditingMessage(message)" class="space-y-3">
              <UTextarea
                :aria-label="t('msg_edit_placeholder')"
                :model-value="editingContent || ''"
                :rows="editorRows()"
                autofocus
                autoresize
                class="w-[min(42rem,72vw)] max-w-full [&_textarea]:leading-7 [&_textarea]:text-pretty"
                :placeholder="t('msg_edit_placeholder')"
                :disabled="savingEditedMessage"
                @update:model-value="updateEditingContent($event)"
              />
              <div class="flex items-center justify-end gap-2">
                <UButton
                  :label="t('action_cancel')"
                  color="neutral"
                  variant="outline"
                  :disabled="savingEditedMessage"
                  @click="
                    () => {
                      void cancelEdit()
                    }
                  "
                />
                <UButton
                  :label="t('msg_update')"
                  color="neutral"
                  :loading="savingEditedMessage"
                  @click="
                    () => {
                      void saveEdit()
                    }
                  "
                />
              </div>
            </div>
            <div
              v-else-if="!shouldHideAssistantBubble(message)"
              :class="
                message.role === 'user'
                  ? isQueuedUserMessage(message)
                    ? 'animate-pulse rounded-xl rounded-tr-lg bg-warning/10 px-4 py-2 text-highlighted ring-1 ring-inset ring-warning/25'
                    : isFailedQueuedUserMessage(message)
                      ? 'rounded-xl rounded-tr-lg bg-error/10 px-4 py-2 text-highlighted ring-1 ring-inset ring-error/25'
                      : 'rounded-xl rounded-tr-lg bg-accented px-4 py-2 text-highlighted'
                  : ''
              "
            >
              <ChatMessageContent
                :message="message"
                :all-messages="messages"
                @click="
                  () => {
                    void handleMessageTap(message)
                  }
                "
                @tool-approval="handleToolApproval"
                @image-error="emit('image-error', $event)"
              />
              <div
                v-if="
                  message.role === 'assistant' &&
                  (getSkillIndicators(message).length || canSpeakMessage(message))
                "
                class="mt-2 flex flex-wrap items-center justify-between gap-2"
              >
                <div
                  v-if="getSkillIndicators(message).length"
                  class="flex flex-wrap items-center gap-1.5"
                >
                  <UTooltip
                    v-for="(indicator, idx) in getSkillIndicators(message)"
                    :key="idx"
                    :text="indicator.tooltip"
                    :content="{ side: 'top' }"
                  >
                    <UBadge
                      color="neutral"
                      variant="soft"
                      size="xs"
                      :icon="indicator.icon"
                      class="rounded-full"
                      tabindex="0"
                    >
                      {{ indicator.label }}
                    </UBadge>
                  </UTooltip>
                </div>
                <div v-if="canSpeakMessage(message)" class="flex items-center gap-1 self-start">
                  <UButton
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    square
                    :aria-label="t('msg_remember')"
                    icon="i-ph-bookmark-simple-bold"
                    @click="
                      () => {
                        void rememberMessage(message)
                      }
                    "
                  />
                  <UButton
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    square
                    :aria-label="t('msg_forget')"
                    icon="i-ph-eraser-bold"
                    @click="
                      () => {
                        void forgetMessage(message)
                      }
                    "
                  />
                  <UButton
                    color="neutral"
                    :variant="isTtsPlaying(message) ? 'solid' : 'ghost'"
                    size="xs"
                    square
                    :loading="isTtsLoading(message)"
                    :aria-label="
                      isTtsPlaying(message)
                        ? t('msg_stop_reading')
                        : t('msg_read_aloud', {
                            voice: selectedGeminiVoice.name,
                            style: t(selectedVoicePreset.label),
                            speed: t(`voice_speed_${voiceSpeed}`)
                          })
                    "
                    :icon="isTtsPlaying(message) ? 'i-ph-square-bold' : 'i-ph-speaker-high-bold'"
                    @click="
                      () => {
                        void playAssistantMessage(message, defaultVoicePreset)
                      }
                    "
                  />
                  <UDropdownMenu
                    :items="getTtsMenuItems(message)"
                    :content="{ side: 'bottom', align: 'start' }"
                  >
                    <UButton
                      color="neutral"
                      variant="ghost"
                      size="xs"
                      square
                      :aria-label="t('msg_voice_choose')"
                      icon="i-ph-caret-down-bold"
                      :disabled="isTtsLoading(message)"
                    />
                  </UDropdownMenu>
                </div>
              </div>
            </div>
            <div
              v-if="canShowTurnStatus(message)"
              class="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted"
            >
              <UBadge
                :color="getTurnStatusColor(getMessageTurnStatus(message))"
                variant="soft"
                size="sm"
              >
                {{ getTurnStatusLabel(getMessageTurnStatus(message)) }}
              </UBadge>
              <span v-if="getMessageTurnFailureReason(message)">
                {{ serverText(getMessageTurnFailureReason(message)!) }}
              </span>
              <UButton
                v-if="getMessageTurnStatus(message) === 'INTERRUPTED'"
                size="xs"
                color="neutral"
                variant="ghost"
                :label="t('msg_resume')"
                :disabled="Boolean(restartingTurnId)"
                @click="
                  () => {
                    resumeTurn(getMessageTurnId(message))
                  }
                "
              />
              <UButton
                v-if="['INTERRUPTED', 'FAILED'].includes(getMessageTurnStatus(message) || '')"
                size="xs"
                color="neutral"
                variant="ghost"
                :label="t('msg_retry')"
                :disabled="Boolean(restartingTurnId)"
                @click="
                  () => {
                    retryTurn(getMessageTurnId(message))
                  }
                "
              />
            </div>
          </template>
          <template #actions="{ message }">
            <template
              v-if="message.role === 'user' && canEditMessages && !isEditingMessage(message)"
            >
              <div
                :class="
                  isTouchDevice
                    ? isActionsVisible(message)
                      ? '!opacity-100 !pointer-events-auto'
                      : '!opacity-0 !pointer-events-none'
                    : ''
                "
                class="flex items-center gap-1 transition-opacity"
              >
                <UButton
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  square
                  :aria-label="t('msg_copy')"
                  icon="i-ph-clipboard-bold"
                  @click="
                    () => {
                      void copyMessage(message)
                    }
                  "
                />
                <UButton
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  square
                  :aria-label="t('msg_remember')"
                  icon="i-ph-bookmark-simple-bold"
                  @click="
                    () => {
                      void rememberMessage(message)
                    }
                  "
                />
                <UButton
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  square
                  :aria-label="t('msg_forget')"
                  icon="i-ph-eraser-bold"
                  @click="
                    () => {
                      void forgetMessage(message)
                    }
                  "
                />
                <UButton
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  square
                  :aria-label="t('msg_edit')"
                  icon="i-ph-note-pencil-bold"
                  @click="
                    () => {
                      void handleEditMessage(message)
                    }
                  "
                />
              </div>
            </template>
          </template>
        </UChatMessages>
        <div
          v-if="showTypingIndicator"
          class="pointer-events-none flex items-start gap-3 px-4 pb-4 pt-2"
        >
          <div class="flex items-center gap-2 rounded-xl px-4 py-3 text-muted">
            <span
              class="h-2.5 w-2.5 animate-[bounce_1s_infinite] rounded-full bg-current [animation-delay:-0.3s]"
            />
            <span
              class="h-2.5 w-2.5 animate-[bounce_1s_infinite] rounded-full bg-current [animation-delay:-0.15s]"
            />
            <span class="h-2.5 w-2.5 animate-[bounce_1s_infinite] rounded-full bg-current" />
          </div>
        </div>
        <div ref="bottomAnchorRef" class="h-px w-full shrink-0" />
      </div>
    </UContainer>
  </div>

  <LazySettingsAiVoiceSettingsModal
    v-if="hasVoiceSettingsOpened"
    v-model:open="isVoiceSettingsOpen"
    v-model:gemini-voice-name="geminiVoiceName"
    v-model:voice-style="defaultVoicePreset"
    v-model:voice-speed="voiceSpeed"
    v-model:auto-read-messages="autoReadMessages"
  />
</template>
