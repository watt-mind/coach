// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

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

afterEach(() => vi.unstubAllGlobals())

it.each([
  ['a room', 'room-a'],
  ['the page before a room was open', '']
])('adds an upload started in %s to that room only (CW-1411)', async (_label, startedIn) => {
  let finish!: (response: unknown) => void
  vi.stubGlobal(
    '$fetch',
    vi.fn(() => new Promise((resolve) => (finish = resolve)))
  )
  const wrapper = await mountSuspended(ChatInput, {
    props: { modelValue: '', roomId: startedIn } as any
  })
  const picker = wrapper.find('input[type=file]')
  Object.defineProperty(picker.element, 'files', {
    configurable: true,
    value: [new File(['x'], 'knee.png', { type: 'image/png' })]
  })
  await picker.trigger('change')
  expect(wrapper.text()).toContain('input_uploading_attachment')

  await wrapper.setProps({ roomId: 'room-a' })
  await wrapper.setProps({ roomId: 'room-b' })
  expect(wrapper.text()).not.toContain('input_uploading_attachment')
  finish({ url: 'https://files.test/knee.png' })
  await flushPromises()
  expect(wrapper.text()).not.toContain('knee.png')

  await wrapper.setProps({ roomId: 'room-a' })
  expect(wrapper.text()).toContain('knee.png')
})

it('keeps an attachment until a room can take it (CW-1428)', async () => {
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ url: 'https://files.test/knee.png' }))
  const wrapper = await mountSuspended(ChatInput, {
    props: { modelValue: 'Look', roomId: '' } as any
  })
  const picker = wrapper.find('input[type=file]')
  Object.defineProperty(picker.element, 'files', {
    configurable: true,
    value: [new File(['x'], 'knee.png', { type: 'image/png' })]
  })
  await picker.trigger('change')
  await flushPromises()

  await wrapper.find('form').trigger('submit')
  expect(wrapper.emitted('submit')).toBeUndefined()
  expect(wrapper.text()).toContain('knee.png')
  expect(wrapper.find('textarea').attributes('disabled')).toBeUndefined()

  await wrapper.setProps({ roomId: 'room-a' })
  await wrapper.find('form').trigger('submit')
  expect(wrapper.emitted('submit')![0]![0]).toMatchObject({
    attachments: [{ filename: 'knee.png' }]
  })
})

it('takes four of five files and says so (CW-1454)', async () => {
  vi.stubGlobal(
    '$fetch',
    vi.fn(async () => ({ url: 'https://files.test/meal.png' }))
  )
  const wrapper = await mountSuspended(ChatInput, {
    props: { modelValue: '', roomId: 'room-a' } as any
  })
  const picker = wrapper.find('input[type=file]')
  const pick = async (names: string[]) => {
    Object.defineProperty(picker.element, 'files', {
      configurable: true,
      value: names.map((name) => new File(['x'], name, { type: 'image/png' }))
    })
    await picker.trigger('change')
    await flushPromises()
  }

  await pick(['1.png', '2.png', '3.png', '4.png', '5.png'])
  await pick(['6.png'])

  expect(wrapper.findAll('button[aria-label="input_remove_attachment"]')).toHaveLength(4)
  const titles = useToast().toasts.value.map((toast) => toast.title)
  expect(titles).toContain('input_error_too_many_files')
})
