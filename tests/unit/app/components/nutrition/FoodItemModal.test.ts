// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import FoodItemModal from '../../../../../app/components/nutrition/FoodItemModal.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const en: Record<string, any> = (await import('~/i18n/en/nutrition.json')).default
  const translate = (key: string) => String(en[key] ?? key)
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) })
  }
})
mockNuxtImport('useFormat', () => () => ({
  formatDate: (date: string) => new Date(date).toISOString().slice(11, 16),
  getUserLocalTime: () => '12:00',
  getUserDateFromLocal: (date: string, time: string) => new Date(`${date}T${time}:00Z`)
}))

const fetchMock = vi.fn()

const rice = {
  id: 'a',
  name: 'Rice',
  meal: 'lunch',
  calories: 300,
  carbs: 50,
  protein: 5,
  fat: 1,
  logged_at: '2026-07-21T12:10:33.000Z'
}

async function openEditor(initialData: Record<string, any> = rice) {
  const wrapper = await mountSuspended(FoodItemModal, {
    props: { open: false, date: '2026-07-21', mode: 'edit', initialData },
    shallow: true
  })
  await wrapper.setProps({ open: true })
  return wrapper.vm as any
}

describe('FoodItemModal', () => {
  beforeEach(() => vi.stubGlobal('$fetch', fetchMock.mockReset().mockResolvedValue({})))
  afterEach(() => vi.unstubAllGlobals())

  it('sends the item as it was opened, and an untouched time unchanged', async () => {
    const vm = await openEditor()
    vm.state.calories = 400
    await vm.onSubmit()
    await flushPromises()

    expect(fetchMock.mock.calls[0]![1].body).toMatchObject({
      item: { calories: 400, logged_at: rice.logged_at },
      original: rice,
      originalMealType: 'lunch'
    })
  })

  it('sends a changed time as a moment on that day', async () => {
    const vm = await openEditor()
    vm.state.logged_at = '13:00'
    await vm.onSubmit()

    expect(fetchMock.mock.calls[0]![1].body.item.logged_at).toBe('2026-07-21T13:00:00.000Z')
  })

  it('says that another food replaced the item, without the old fluid', async () => {
    const vm = await openEditor({ ...rice, name: 'Water', water_ml: 750 })
    vm.handleSelectFoodFromSearch({ name: 'Rice', amount: 100, unit: 'g', calories: 130 })
    await vm.onSubmit()

    const { body } = fetchMock.mock.calls[0]![1]
    expect(body.replaced).toBe(true)
    expect(body.item).not.toHaveProperty('water_ml')
  })
})
