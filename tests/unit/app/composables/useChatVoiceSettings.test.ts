// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import {
  resetChatVoiceSettingsCache,
  useChatVoiceSettings
} from '../../../../app/composables/useChatVoiceSettings'

const authData = ref<{ user?: { id: string } } | null>({ user: { id: 'user-1' } })

mockNuxtImport('useAuth', () => () => ({
  data: authData
}))

describe('useChatVoiceSettings', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    resetChatVoiceSettingsCache()
    authData.value = { user: { id: 'user-1' } }
    fetchMock.mockReset()
    vi.stubGlobal('$fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('fetches /api/settings/ai once across mounts and deduplicates concurrent loads', async () => {
    fetchMock.mockResolvedValue({
      aiTtsStyle: 'calm',
      aiTtsVoiceName: 'Kore',
      aiTtsSpeed: 'fast',
      aiTtsAutoReadMessages: true
    })

    const first = useChatVoiceSettings()
    const second = useChatVoiceSettings()

    const [a, b] = await Promise.all([first.loadVoiceSettings(), second.loadVoiceSettings()])
    const c = await second.loadVoiceSettings()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/api/settings/ai')
    expect(a?.aiTtsStyle).toBe('calm')
    expect(b?.aiTtsSpeed).toBe('fast')
    expect(c?.aiTtsAutoReadMessages).toBe(true)
  })

  it('does not take a patch for the settings before they are loaded', async () => {
    fetchMock.mockResolvedValue({ aiTtsAutoReadMessages: true })

    const voice = useChatVoiceSettings()
    voice.updateCachedVoiceSettings({})

    expect((await voice.loadVoiceSettings())?.aiTtsAutoReadMessages).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('updates cached settings after save and re-fetches when the signed-in user changes', async () => {
    fetchMock
      .mockResolvedValueOnce({ aiTtsStyle: 'coach', aiTtsSpeed: 'normal' })
      .mockResolvedValueOnce({ aiTtsStyle: 'direct', aiTtsSpeed: 'slow' })

    const voice = useChatVoiceSettings()
    await voice.loadVoiceSettings()
    voice.updateCachedVoiceSettings({ aiTtsStyle: 'energetic' })

    const updated = await voice.loadVoiceSettings()
    expect(updated?.aiTtsStyle).toBe('energetic')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    authData.value = { user: { id: 'user-2' } }
    const otherUser = await voice.loadVoiceSettings()
    expect(otherUser?.aiTtsStyle).toBe('direct')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
