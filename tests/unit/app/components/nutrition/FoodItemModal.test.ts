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

  it('opens an imported item that has only a product name', async () => {
    const vm = await openEditor({ ...rice, name: undefined, product_name: 'Banana' })
    expect(vm.state.name).toBe('Banana')
  })

  it('refuses an amount of zero or less, but not an old item without one (CW-1391)', async () => {
    const vm = await openEditor({ ...rice, amount: 100, unit: 'g' })
    for (const amount of [0, -5, '']) {
      const { success, error } = vm.schema.safeParse({ ...vm.state, amount })
      expect(success).toBe(false)
      expect(error.issues[0].message).toBe('Enter an amount greater than 0')
    }
    expect(vm.schema.safeParse({ ...vm.state, amount: 50 }).success).toBe(true)

    const old = await openEditor()
    expect(old.schema.safeParse(old.state).error).toBeUndefined()
  })

  it('shows the quantity text of food logged in the chat as amount and unit', async () => {
    const vm = await openEditor({ ...rice, quantity: '1 cup' })

    expect(vm.state).toMatchObject({ amount: 1, unit: 'cup' })
    vm.state.amount = 2
    await flushPromises()
    expect(vm.state.calories).toBe(600)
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

  it('shows the nutrients of a new amount before saving, and keeps a typed one', async () => {
    const vm = await openEditor({ ...rice, amount: 100, unit: 'g' })
    vm.state.calories = 350
    vm.state.amount = 200
    await flushPromises()
    expect(vm.state).toMatchObject({ calories: 350, carbs: 100, protein: 10, fat: 2 })

    vm.state.amount = 100
    await flushPromises()
    expect(vm.state).toMatchObject({ calories: 350, carbs: 50, protein: 5, fat: 1 })

    await vm.onSubmit()
    expect(fetchMock.mock.calls[0]![1].body.nutrientsMatchAmount).toBe(true)
  })

  it('scales a food from the database when its amount is changed afterwards', async () => {
    const vm = await openEditor({ ...rice, amount: 1, unit: 'g' })
    vm.handleSelectFoodFromSearch({
      name: 'Oats',
      amount: 50,
      unit: 'g',
      calories: 190,
      carbs: 30,
      protein: 6.5,
      fat: 3.5,
      fiber: 5
    })
    await flushPromises()
    expect(vm.state).toMatchObject({ calories: 190, carbs: 30 })

    vm.state.amount = 100
    await flushPromises()
    expect(vm.state).toMatchObject({ calories: 380, carbs: 60, protein: 13, fat: 7, fiber: 10 })
  })

  it('says that the meal was picked, not only suggested', async () => {
    const wrapper = await mountSuspended(FoodItemModal, {
      props: { open: false, date: '2026-07-21', mode: 'add', initialData: { mealType: 'snacks' } },
      global: {
        stubs: {
          UModal: { template: '<div><slot name="body" /></div>' },
          NutritionFoodSearchModal: true,
          UForm: { template: '<form><slot /></form>' },
          UFormField: { template: '<div><slot /></div>' },
          USelect: { template: `<i class="pick" @click="$emit('update:modelValue', 'lunch')" />` }
        }
      }
    })
    await wrapper.setProps({ open: true })
    const vm = wrapper.vm as any
    const lastBody = () => fetchMock.mock.lastCall![1].body
    await vm.onSubmit()
    expect(lastBody()).not.toHaveProperty('mealChosen')

    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await wrapper.find('.pick').trigger('click')
    await vm.onSubmit()
    expect(lastBody()).toMatchObject({ mealType: 'lunch', mealChosen: true })
  })

  it('adds a food under one id until the form is opened again (CW-1428)', async () => {
    const wrapper = await mountSuspended(FoodItemModal, {
      props: { open: false, date: '2026-07-21', mode: 'add' },
      shallow: true
    })
    await wrapper.setProps({ open: true })
    const vm = wrapper.vm as any
    const sent = () => fetchMock.mock.calls.map(([, { body }]) => body)

    fetchMock.mockRejectedValueOnce(new Error('Failed to fetch'))
    await vm.onSubmit()
    // It was saved after all, and the athlete has corrected it meanwhile
    vm.state.calories = 500
    fetchMock.mockRejectedValueOnce(
      Object.assign(new Error(), { data: { data: { exists: true } } })
    )
    await vm.onSubmit()
    expect(sent().map(({ action }) => action)).toEqual(['add', 'add', 'update'])
    expect(sent()[2].item.calories).toBe(500)
    expect(sent()[0].item.id).toBeTruthy()
    expect(new Set(sent().map(({ item }) => item.id)).size).toBe(1)

    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await vm.onSubmit()
    expect(sent()[3].item.id).not.toBe(sent()[0].item.id)
  })

  it('leaves the time the server chose when a saved food is corrected (CW-1428)', async () => {
    const wrapper = await mountSuspended(FoodItemModal, {
      props: { open: false, date: '2026-07-21', mode: 'add' },
      shallow: true
    })
    await wrapper.setProps({ open: true })
    const vm = wrapper.vm as any
    vm.state.logged_at = ''
    fetchMock.mockRejectedValueOnce(
      Object.assign(new Error(), { data: { data: { exists: true } } })
    )
    await vm.onSubmit()
    const { action, item } = fetchMock.mock.lastCall![1].body
    expect(action).toBe('update')
    expect(item.logged_at).toBeUndefined()
  })

  it('saves to the day it was opened for after the page has moved on (CW-1423)', async () => {
    const wrapper = await mountSuspended(FoodItemModal, {
      props: { open: false, date: '2026-07-21', nutritionId: 'yesterday', mode: 'add' },
      shallow: true
    })
    await wrapper.setProps({ open: true })
    const vm = wrapper.vm as any
    vm.state.name = 'Rice'
    vm.state.logged_at = '23:59'
    await wrapper.setProps({ date: '2026-07-22', nutritionId: 'today' })
    await vm.onSubmit()

    expect(fetchMock.mock.calls[0]![0]).toBe('/api/nutrition/yesterday/items')
    expect(fetchMock.mock.calls[0]![1].body.item.logged_at).toBe('2026-07-21T23:59:00.000Z')
  })

  it('sends what was first sent with a food that turns out to be saved already', async () => {
    const wrapper = await mountSuspended(FoodItemModal, {
      props: { open: false, date: '2026-07-21', mode: 'add' },
      shallow: true
    })
    await wrapper.setProps({ open: true })
    const vm = wrapper.vm as any
    vm.state.name = 'Toast'
    fetchMock
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce({ statusCode: 409, data: { data: { exists: true } } })
    await vm.onSubmit()
    vm.state.calories = 120
    await vm.onSubmit()
    await flushPromises()

    const [first, , update] = fetchMock.mock.calls.map((call) => call[1].body)
    expect(update).toMatchObject({
      action: 'update',
      item: { id: first.item.id, calories: 120 },
      original: { name: 'Toast', calories: 0, mealType: 'breakfast' },
      originalMealType: 'breakfast'
    })
  })

  it('leaves a dialog opened again alone when the earlier save is answered', async () => {
    let answer: () => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise<void>((resolve) => (answer = resolve)))
    const wrapper = await mountSuspended(FoodItemModal, {
      props: { open: false, date: '2026-07-21', mode: 'add' },
      shallow: true
    })
    await wrapper.setProps({ open: true })
    const vm = wrapper.vm as any
    vm.state.name = 'Porridge'
    const saving = vm.onSubmit()

    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    vm.state.name = 'Banana'
    answer()
    await saving

    expect(wrapper.emitted('update:open')).toBeUndefined()
    expect(wrapper.emitted('updated')).toHaveLength(1)
    expect(vm.state.name).toBe('Banana')
    expect(vm.loading).toBe(false)
  })
})

it('warns when an ambiguous portion prevents automatic scaling', async () => {
  const vm = await openEditor({ ...rice, quantity: '1.500 g', calories: 1100 })
  vm.state.amount = 750
  vm.state.unit = 'g'
  await flushPromises()
  expect(vm.state.calories).toBe(1100)
  expect(vm.nutrientsUnscaled).toBe(true)
})
