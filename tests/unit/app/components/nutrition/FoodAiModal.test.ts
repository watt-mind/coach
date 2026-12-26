// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { USelect } from '#components'
import { computed } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import FoodAiModal from '../../../../../app/components/nutrition/FoodAiModal.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

async function log(initialContext: any, pick?: string) {
  const fetchMock = vi.fn().mockResolvedValue({ success: true })
  vi.stubGlobal('$fetch', fetchMock)
  const wrapper = await mountSuspended(FoodAiModal, {
    props: { open: false, date: '2026-07-21', initialContext },
    global: {
      stubs: { UModal: { template: '<div><slot name="body" /><slot name="footer" /></div>' } }
    }
  })
  await wrapper.setProps({ open: true })
  if (pick) await wrapper.findComponent(USelect).vm.$emit('update:modelValue', pick)
  await wrapper.find('textarea').setValue('a sandwich at 13:00')
  await wrapper.findAll('button').at(-1)!.trigger('click')
  await vi.waitFor(() => expect(fetchMock.mock.calls.some((c) => c[1]?.body?.query)).toBe(true))
  return fetchMock.mock.calls.find((c) => c[1]?.body?.query)![1].body
}

describe('FoodAiModal', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('sends an untouched meal of the general button as a default', async () => {
    expect(await log({ mealType: 'snacks', mealChosen: false })).toMatchObject({
      mealType: 'snacks',
      mealChosen: false
    })
  })

  it('sends the meal it was opened from as chosen', async () => {
    expect(await log({ mealType: 'lunch', mealChosen: true })).toMatchObject({
      mealType: 'lunch',
      mealChosen: true
    })
  })

  it('sends an entry again under the same id, and a changed one under its own (CW-1428)', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('Failed to fetch'))
    vi.stubGlobal('$fetch', fetchMock)
    const wrapper = await mountSuspended(FoodAiModal, {
      props: { open: false, date: '2026-07-21' },
      shallow: true
    })
    await wrapper.setProps({ open: true })
    const vm = wrapper.vm as any
    vm.query = 'a banana'
    await vm.onLog()
    await vm.onLog()
    vm.query = 'two bananas'
    await vm.onLog()

    const [first, again, changed] = fetchMock.mock.calls.map((call) => call[1].body.entryId)
    expect(first).toBeTruthy()
    expect(again).toBe(first)
    expect(changed).not.toBe(first)
  })

  it('sends a meal picked in the selector as chosen', async () => {
    expect(await log({ mealType: 'snacks', mealChosen: false }, 'dinner')).toMatchObject({
      mealType: 'dinner',
      mealChosen: true
    })
  })

  it('leaves a dialog opened again alone when the earlier entry is logged', async () => {
    let answer: (value: unknown) => void = () => {}
    vi.stubGlobal(
      '$fetch',
      vi.fn(() => new Promise((resolve) => (answer = resolve)))
    )
    const wrapper = await mountSuspended(FoodAiModal, {
      props: { open: false, date: '2026-07-21' },
      shallow: true
    })
    await wrapper.setProps({ open: true })
    const vm = wrapper.vm as any
    vm.query = 'a banana'
    const sending = vm.onLog()

    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    vm.query = 'an apple'
    answer({ success: true })
    await sending

    expect(wrapper.emitted('update:open')).toBeUndefined()
    expect(wrapper.emitted('updated')).toHaveLength(1)
  })

  it('tells about a failed entry after the dialog was closed', async () => {
    let fail: (error: unknown) => void = () => {}
    vi.stubGlobal(
      '$fetch',
      vi.fn(() => new Promise((_, reject) => (fail = reject)))
    )
    const wrapper = await mountSuspended(FoodAiModal, {
      props: { open: false, date: '2026-07-21' },
      shallow: true
    })
    await wrapper.setProps({ open: true })
    const vm = wrapper.vm as any
    vm.query = 'a banana'
    const sending = vm.onLog()
    await wrapper.setProps({ open: false })
    fail(new Error('offline'))
    await sending

    expect(useToast().toasts.value.at(-1)).toMatchObject({ title: 'save_failed' })
  })
})
