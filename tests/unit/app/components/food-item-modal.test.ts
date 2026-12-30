// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import FoodItemModal from '../../../../app/components/nutrition/FoodItemModal.vue'

// Templates call t(key); the script calls t.value(key).
vi.mock('@tolgee/vue', async (importOriginal) => {
  const en: Record<string, any> = (await import('~/i18n/en/nutrition.json')).default
  const translate = (key: string, params?: Record<string, unknown>) =>
    String(en[key] ?? key).replace(/\{(\w+)\}/g, (match, name) => String(params?.[name] ?? match))
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) })
  }
})

const { toast, SLOT_START } = vi.hoisted(() => ({
  toast: vi.fn(),
  SLOT_START: Date.UTC(2026, 6, 21, 19)
}))
mockNuxtImport('useToast', () => () => ({ add: toast }))
mockNuxtImport('useFormat', () => () => ({
  formatDate: (date: unknown, format: string) =>
    date instanceof Date && date.getTime() === SLOT_START
      ? format === 'yyyy-MM-dd'
        ? '2026-07-21'
        : '19:00'
      : format === 'yyyy-MM-dd'
        ? '2026-07-22'
        : '08:00',
  getUserLocalTime: () => '08:00',
  getUserDateFromLocal: () => new Date('2026-07-21T08:00:00Z')
}))

const open = async (initialData: Record<string, unknown>) => {
  const wrapper = await mountSuspended(FoodItemModal, {
    shallow: true,
    props: { open: false, nutritionId: 'n1', date: '2026-07-21', mode: 'edit', initialData }
  })
  await wrapper.setProps({ open: true })
  return wrapper
}

describe('FoodItemModal delete', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    toast.mockReset()
    fetchMock.mockReset().mockResolvedValue({ success: true })
    vi.stubGlobal('$fetch', fetchMock)
    vi.stubGlobal('confirm', () => true)
  })

  it('uses the meal the entry is stored in, not a leftover type or the picker', async () => {
    const wrapper = await open({ id: 'a', name: 'Oats', mealType: 'breakfast', meal: 'lunch' })
    const vm = wrapper.vm as any
    expect(vm.state.mealType).toBe('lunch')

    vm.state.mealType = 'dinner'
    await vm.onDelete()

    expect(fetchMock.mock.calls[0]![1].body).toEqual({
      action: 'delete',
      mealType: 'lunch',
      itemId: 'a'
    })
  })

  it('shows the error and reloads the list when the entry no longer exists', async () => {
    fetchMock.mockRejectedValue(Object.assign(new Error('gone'), { statusCode: 404 }))
    const wrapper = await open({ id: 'a', name: 'Oats', meal: 'lunch' })

    await (wrapper.vm as any).onDelete()

    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ color: 'error' }))
    expect(wrapper.emitted('updated')).toHaveLength(1)
  })
})

describe('FoodItemModal food search', () => {
  it('takes fiber and sugar from the chosen food, zero included', async () => {
    const wrapper = await open({ id: 'a', name: 'Oats', meal: 'lunch', fiber: 9, sugar: 9 })
    const vm = wrapper.vm as any

    vm.handleSelectFoodFromSearch({ name: 'Cola', amount: 100, unit: 'g', fiber: 0, sugar: 11 })

    expect(vm.state).toMatchObject({ fiber: 0, sugar: 11 })
  })

  it('does not keep the absorption of the food that was there before', async () => {
    const wrapper = await open({ id: 'a', name: 'Gel', meal: 'lunch', absorptionType: 'RAPID' })
    const vm = wrapper.vm as any

    vm.handleSelectFoodFromSearch({ name: 'Pasta', amount: 100, unit: 'g' })

    expect(vm.state.absorptionType).toBe('BALANCED')
  })
})

describe('FoodItemModal new entry', () => {
  it('leaves the time of another day to the server', async () => {
    const wrapper = await mountSuspended(FoodItemModal, {
      shallow: true,
      props: { open: false, date: '2026-07-21', mode: 'add', initialData: { mealType: 'lunch' } }
    })
    await wrapper.setProps({ open: true })

    expect((wrapper.vm as any).state.logged_at).toBe('')
  })

  it('takes the time of the slot on another day, until the meal is changed', async () => {
    const wrapper = await mountSuspended(FoodItemModal, {
      shallow: true,
      props: {
        open: false,
        date: '2026-07-21',
        mode: 'add',
        initialData: { mealType: 'snacks', slotStart: new Date(SLOT_START) }
      }
    })
    await wrapper.setProps({ open: true })
    const vm = wrapper.vm as any
    expect(vm.state.logged_at).toBe('19:00')

    vm.state.mealType = 'lunch'
    await wrapper.vm.$nextTick()
    expect(vm.state.logged_at).toBe('')
  })

  it('shows the volume of water that was stored without an amount', async () => {
    const wrapper = await open({
      id: 'w',
      name: 'Water',
      meal: 'snacks',
      entryType: 'HYDRATION',
      water_ml: 500
    })

    expect((wrapper.vm as any).state).toMatchObject({ amount: 500, unit: 'ml' })
  })
})

describe('FoodItemModal conflicting edit', () => {
  it('does not send values back that the form does not show', async () => {
    const item = { id: 'a', name: 'Tea', meal: 'lunch', amount: 250, unit: 'ml', water_ml: 250 }
    const stored = { ...item, amount: 500, water_ml: 500, fiber: 2 }
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce({
        statusCode: 409,
        data: { data: { reload: true, stored, mealType: 'lunch' } }
      })
      .mockResolvedValue({ success: true })
    vi.stubGlobal('$fetch', fetchMock)
    const wrapper = await open(item)
    const vm = wrapper.vm as any
    vm.state.name = 'Green tea'
    await vm.onSubmit()
    await vm.onSubmit()

    expect(fetchMock.mock.calls[1]![1].body.item).toMatchObject({
      name: 'Green tea',
      amount: 500,
      water_ml: 500,
      fiber: 2
    })
  })

  it('deletes from the meal that the conflict reported (CW-1527)', async () => {
    const item = { id: 'a', name: 'Oats', meal: 'breakfast', amount: 100, unit: 'g' }
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce({
        statusCode: 409,
        data: { data: { reload: true, stored: item, mealType: 'lunch' } }
      })
      .mockResolvedValue({ success: true })
    vi.stubGlobal('$fetch', fetchMock)
    vi.stubGlobal('confirm', () => true)
    const wrapper = await open(item)
    const vm = wrapper.vm as any
    vm.state.mealType = 'dinner'
    await vm.onSubmit()
    await vm.onDelete()

    expect(fetchMock.mock.calls[1]![1].body).toEqual({
      action: 'delete',
      mealType: 'lunch',
      itemId: 'a'
    })
  })

  it('keeps the draft and saves it against the stored food the second time', async () => {
    toast.mockReset()
    const item = { id: 'a', name: 'Oats', meal: 'breakfast', amount: 100, unit: 'g', protein: 10 }
    const stored = { ...item, amount: 150, protein: 15, calories: 570 }
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce({
        statusCode: 409,
        data: { data: { reload: true, stored, mealType: 'breakfast' } }
      })
      .mockResolvedValue({ success: true })
    vi.stubGlobal('$fetch', fetchMock)
    const wrapper = await open({ ...item, calories: 380 })
    const vm = wrapper.vm as any
    vm.state.amount = 175
    await wrapper.vm.$nextTick()
    vm.state.protein = 12

    await vm.onSubmit()

    expect(wrapper.emitted('update:open')).toBeUndefined()
    expect(vm.state).toMatchObject({ amount: 175, protein: 12, calories: 665 })
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ description: expect.stringContaining('150') })
    )

    await vm.onSubmit()
    expect(fetchMock.mock.calls[1]![1].body).toMatchObject({
      original: { amount: 150 },
      item: { amount: 175, protein: 12 }
    })
  })
})
