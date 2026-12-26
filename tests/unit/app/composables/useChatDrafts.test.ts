import { describe, expect, it } from 'vitest'
import { effectScope, ref } from 'vue'
import { useChatDrafts } from '../../../../app/composables/useChatDrafts'

const start = (room: string) => {
  const roomId = ref(room)
  return { roomId, ...effectScope().run(() => useChatDrafts(roomId))! }
}

describe('useChatDrafts (CW-1411)', () => {
  it('keeps the unsent text with its room', () => {
    const { roomId, text, append } = start('a')
    text.value = 'About my knee'
    roomId.value = 'b'
    expect(text.value).toBe('')
    text.value = 'About my race'
    append('a', 'and my hip')

    roomId.value = 'a'
    expect(text.value).toBe('About my knee and my hip')
    roomId.value = 'b'
    expect(text.value).toBe('About my race')
  })

  it('gives text typed before a room was open to the first room only', () => {
    const { roomId, text } = start('')
    text.value = 'Hello'
    roomId.value = 'a'
    expect(text.value).toBe('Hello')
    roomId.value = 'b'
    expect(text.value).toBe('')
  })

  it('forgets everything when another athlete uses the page', () => {
    const { roomId, text, clear } = start('a')
    text.value = 'Private'
    clear()
    expect(text.value).toBe('')
    roomId.value = 'b'
    roomId.value = 'a'
    expect(text.value).toBe('')
  })
})
