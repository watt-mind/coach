// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import FoodSearchModal from '../../../../../app/components/nutrition/FoodSearchModal.vue'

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

const food = (name: string, kcal: number) => ({
  name,
  serving_size_g: 50,
  nutrients_per_100g: { calories_kcal: kcal, protein_g: kcal / 10, carbs_g: 20, fat_g: 2 }
})

function createDeferred() {
  let resolve!: (value: any) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<any>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const fetchMock = vi.fn()
let requests: ReturnType<typeof createDeferred>[]

async function mountModal() {
  const wrapper = await mountSuspended(FoodSearchModal, {
    props: { open: true },
    shallow: true,
    global: { renderStubDefaultSlot: true }
  })
  return { wrapper, vm: wrapper.vm as any }
}

// Sets the query and lets the debounce fire, so the request is in flight
async function search(vm: any, query: string) {
  vm.searchQuery = query
  await nextTick()
  await vi.advanceTimersByTimeAsync(300)
}

describe('FoodSearchModal request ordering', () => {
  beforeEach(() => {
    requests = []
    fetchMock.mockReset().mockImplementation(() => {
      const request = createDeferred()
      requests.push(request)
      return request.promise
    })
    vi.stubGlobal('$fetch', fetchMock)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps the selection when an older search resolves late, and logs that item', async () => {
    const { wrapper, vm } = await mountModal()
    const chosen = food('Banana bread', 300)

    await search(vm, 'apple')
    await search(vm, 'banana')
    requests[1]!.resolve({ items: [food('Banana', 90), chosen] })
    await flushPromises()
    vm.selectItem(vm.items[1])

    requests[0]!.resolve({ items: [food('Apple', 50)] })
    await flushPromises()

    expect(vm.items.map((i: any) => i.name)).toEqual(['Banana', 'Banana bread'])
    expect(vm.selectedItem.name).toBe('Banana bread')

    vm.confirmSelection()
    expect(wrapper.emitted('select-food')![0]![0]).toMatchObject({
      name: 'Banana bread',
      amount: 50,
      calories: 150,
      protein: 15,
      carbs: 10,
      fat: 1
    })
  })

  it.each([
    ['Water', 0, undefined, 'ml'],
    ['Sparkling water', 0, undefined, 'ml'],
    ['Cola', 42, ['en:beverages'], 'ml'],
    ['Soup', 30, ['en:plant-based-foods-and-beverages'], 'g'],
    ['Coconut water', 19, undefined, 'g']
  ])('measures %s in %s kcal as %s', async (name, kcal, categories, unit) => {
    const { wrapper, vm } = await mountModal()
    vm.selectItem({
      name,
      categories,
      nutrients_per_100g: { calories_kcal: kcal, protein_g: 0, carbs_g: kcal / 4, fat_g: 0 }
    })
    vm.confirmSelection()

    expect(wrapper.emitted('select-food')![0]![0]).toMatchObject({ amount: 100, unit })
  })

  it.each([0, -50, ''])('adds nothing for a portion of %j (CW-1391)', async (portion) => {
    const { wrapper, vm } = await mountModal()
    vm.selectItem(food('Banana', 90))
    vm.portionGrams = portion
    await nextTick()

    vm.confirmSelection()

    expect(vm.calculatedPortion.calories).toBe(0)
    expect(wrapper.emitted('select-food')).toBeUndefined()
  })

  it('ignores a response that arrives after the query is cleared', async () => {
    const { vm } = await mountModal()

    await search(vm, 'apple')
    vm.searchQuery = ''
    await nextTick()
    expect(vm.loading).toBe(false)

    requests[0]!.resolve({ items: [food('Apple', 50)] })
    await flushPromises()

    expect(vm.items).toEqual([])
    expect(vm.selectedItem).toBeNull()
  })

  it('ignores a late failure and stays loading until the newest search settles', async () => {
    const { vm } = await mountModal()

    await search(vm, 'apple')
    await search(vm, 'banana')
    requests[0]!.reject(new Error('timeout'))
    await flushPromises()

    expect(vm.errorMessage).toBe('')
    expect(vm.loading).toBe(true)

    requests[1]!.resolve({ items: [food('Banana', 90)] })
    await flushPromises()

    expect(vm.selectedItem.name).toBe('Banana')
    expect(vm.loading).toBe(false)
  })

  it('offers nothing found for another input', async () => {
    const { vm } = await mountModal()
    await search(vm, 'banana')
    requests[0]!.resolve({ items: [food('Banana', 90)] })
    await flushPromises()

    vm.searchQuery = 'bananas'
    await nextTick()
    expect(vm.selectedItem).toBeNull()

    await vi.advanceTimersByTimeAsync(300)
    requests[1]!.resolve({ items: [food('Banana', 90)] })
    await flushPromises()
    vm.searchMode = 'barcode'
    await nextTick()

    expect(vm.items).toEqual([])
    expect(vm.selectedItem).toBeNull()
  })

  it('does not let a keyword search overwrite a newer barcode lookup', async () => {
    const { vm } = await mountModal()

    await search(vm, 'apple')
    vm.searchMode = 'barcode'
    vm.barcodeQuery = '123'
    const lookup = vm.performBarcodeLookup()
    requests[1]!.resolve({ item: food('Scanned bar', 400) })
    await lookup

    requests[0]!.resolve({ items: [food('Apple', 50)] })
    await flushPromises()

    expect(vm.selectedItem.name).toBe('Scanned bar')
  })
})
