// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import ChatInput from '../../../../app/components/chat/ChatInput.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const { ref } = await import('vue')
  const t = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) }),
    useTolgee: () => ref({ getLanguage: () => 'en' })
  }
})

it('releases a microphone granted after the chat was left (CW-1247)', async () => {
  const stop = vi.fn()
  let allow!: (stream: unknown) => void
  const getUserMedia = vi.fn(() => new Promise((resolve) => (allow = resolve)))
  const start = vi.fn()
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia }
  })
  vi.stubGlobal(
    'MediaRecorder',
    class {
      static isTypeSupported = () => false
      addEventListener() {}
      start = start
    }
  )

  const wrapper = await mountSuspended(ChatInput, {
    props: { modelValue: '', status: 'ready' } as any
  })
  await flushPromises()
  const microphone = wrapper
    .findAll('button')
    .find((button) => button.html().includes('microphone'))!
  await microphone.trigger('click')
  expect(getUserMedia).toHaveBeenCalled()

  wrapper.unmount()
  allow({ getTracks: () => [{ stop }] })
  await flushPromises()

  expect(stop).toHaveBeenCalled()
  expect(start).not.toHaveBeenCalled()
})
