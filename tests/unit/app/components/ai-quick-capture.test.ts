// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import AiQuickCapture from '../../../../app/components/AiQuickCapture.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const { ref } = await import('vue')
  const t = (key: any) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) }),
    useTolgee: () => ref({ getLanguage: () => 'en' })
  }
})

const { chat } = vi.hoisted(() => ({ chat: {} as any }))
mockNuxtImport('useQuickChat', () => () => chat)
mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }) as any)

beforeEach(() => {
  Object.assign(chat, {
    roomId: ref('room-1'),
    messages: ref([{ id: 'q', role: 'user', parts: [] }]),
    isAnswering: ref(false),
    needsApproval: ref(false),
    send: vi.fn(async () => {}),
    reset: vi.fn()
  })
})
afterEach(() => {
  vi.useRealTimers()
})

const mountOpen = async () => {
  const wrapper = await mountSuspended(AiQuickCapture, {
    global: {
      stubs: { LazyChatMessageContent: true, Transition: false },
      directives: { press: {} }
    }
  })
  const ask = async (text: string) => {
    await wrapper.find('input').setValue(text)
    await wrapper.find('input').trigger('keyup.enter')
  }
  await ask('First')
  return { wrapper, ask }
}

it('does not discard a question sent right after closing (CW-1411)', async () => {
  const { wrapper, ask } = await mountOpen()
  vi.useFakeTimers()

  await wrapper
    .findAll('button')
    .find((button) => button.attributes('aria-label')?.includes('close'))!
    .trigger('click')
  await ask('Second')
  await vi.advanceTimersByTimeAsync(2000)

  // Once, before the question goes to a new room.
  expect(chat.reset).toHaveBeenCalledTimes(1)
  expect(chat.send).toHaveBeenLastCalledWith('Second')
  expect(chat.reset.mock.invocationCallOrder[0]).toBeLessThan(chat.send.mock.invocationCallOrder[1])
})

it('links to the chat when the answer waits for an approval (CW-1411)', async () => {
  const { wrapper } = await mountOpen()
  expect(wrapper.text()).not.toContain('quick_capture_needs_approval')

  chat.needsApproval.value = true
  await wrapper.vm.$nextTick()

  expect(wrapper.text()).toContain('quick_capture_needs_approval')
  const link = wrapper
    .findAll('a')
    .find((entry) => entry.text().includes('quick_capture_review_approval'))
  expect(link?.attributes('href')).toBe('/chat?room=room-1')
})
