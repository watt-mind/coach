export interface ChatVoiceSettings {
  aiTtsStyle?: string
  aiTtsVoiceName?: string
  aiTtsSpeed?: string
  aiTtsAutoReadMessages?: boolean
}

let cachedUserId: string | null = null
let cachedSettings: ChatVoiceSettings | null = null
let inFlightPromise: Promise<ChatVoiceSettings | null> | null = null

export function resetChatVoiceSettingsCache() {
  cachedUserId = null
  cachedSettings = null
  inFlightPromise = null
}

export function useChatVoiceSettings() {
  const { data: authData } = useAuth()
  const currentUserId = computed(() => (authData.value?.user as any)?.id || null)

  async function loadVoiceSettings(): Promise<ChatVoiceSettings | null> {
    const userId = currentUserId.value

    if (cachedSettings && cachedUserId === userId) {
      return cachedSettings
    }

    if (cachedUserId !== userId) {
      cachedSettings = null
      inFlightPromise = null
      cachedUserId = userId
    }

    if (inFlightPromise) {
      return inFlightPromise
    }

    const targetUserId = userId
    inFlightPromise = ($fetch as any)('/api/settings/ai')
      .then((settings: ChatVoiceSettings) => {
        if (cachedUserId === targetUserId) {
          cachedSettings = {
            aiTtsStyle: settings?.aiTtsStyle,
            aiTtsVoiceName: settings?.aiTtsVoiceName,
            aiTtsSpeed: settings?.aiTtsSpeed,
            aiTtsAutoReadMessages: settings?.aiTtsAutoReadMessages
          }
        }
        return settings
      })
      .finally(() => {
        inFlightPromise = null
      })

    return inFlightPromise
  }

  function updateCachedVoiceSettings(patch: ChatVoiceSettings) {
    // A patch of an unloaded cache would pass for the whole settings, so load them afresh
    if (!cachedSettings || cachedUserId !== currentUserId.value) {
      resetChatVoiceSettingsCache()
      return
    }
    cachedSettings = { ...cachedSettings, ...patch }
  }

  return {
    loadVoiceSettings,
    updateCachedVoiceSettings
  }
}
