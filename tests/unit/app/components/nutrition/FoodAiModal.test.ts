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

  it('sends a meal picked in the selector as chosen', async () => {
    expect(await log({ mealType: 'snacks', mealChosen: false }, 'dinner')).toMatchObject({
      mealType: 'dinner',
      mealChosen: true
    })
  })
})
