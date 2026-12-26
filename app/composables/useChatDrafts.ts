import type { Ref } from 'vue'

/**
 * Unsent text of each chat room. It lives only as long as the page, so the next person who signs in
 * on the device can't see it.
 */
export function useChatDrafts(roomId: Ref<string>) {
  const drafts = ref<Record<string, string>>({})

  const text = computed({
    get: () => drafts.value[roomId.value] ?? '',
    set: (value: string) => {
      drafts.value[roomId.value] = value
    }
  })

  // What was typed before the first room was open belongs to that room.
  watch(
    roomId,
    (next, previous) => {
      const early = drafts.value['']
      if (previous || !next || !early) return
      drafts.value[next] = [drafts.value[next], early].filter(Boolean).join('\n\n')
      drafts.value[''] = ''
    },
    { flush: 'sync' }
  )

  const append = (room: string, addition: string) => {
    drafts.value[room] = [drafts.value[room]?.trim(), addition].filter(Boolean).join(' ')
  }

  const clear = () => {
    drafts.value = {}
  }

  return { text, append, clear }
}
