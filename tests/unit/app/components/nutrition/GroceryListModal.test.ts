// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import GroceryListModal from '../../../../../app/components/nutrition/GroceryListModal.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const en: Record<string, any> = (await import('~/i18n/en/nutrition.json')).default
  const translate = (key: string) => String(en[key] ?? key)
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) })
  }
})
mockNuxtImport('useLocalizedDate', () => () => ({ formatLocalizedDate: (day: string) => day }))

const fetchMock = vi.fn()

async function mountList(response: object) {
  vi.stubGlobal('$fetch', fetchMock.mockResolvedValue(response))
  const wrapper = await mountSuspended(GroceryListModal, {
    props: { open: false, weekStart: '2026-07-20', weekEnd: '2026-07-26' },
    global: {
      stubs: { UModal: { template: '<div><slot name="body" /></div>' }, UTabs: true, UIcon: true }
    }
  })
  await wrapper.setProps({ open: true })
  await flushPromises()
  return wrapper.text()
}

describe('GroceryListModal', () => {
  afterEach(() => vi.unstubAllGlobals())

  const excludedMeals = [{ mealId: 'm1', date: '2026-07-21', title: 'Peanut noodles' }]
  const oats = { ingredient: 'Oats', unit: 'g', quantity: 40, sourceMeals: [] }

  it.each([
    ['next to other items', [oats]],
    ['when nothing else is on the list', []]
  ])('names the meals left out %s', async (_label, items) => {
    const text = await mountList({ items, excludedMeals, totals: { ingredients: 1, meals: 1 } })

    expect(text).toContain('name a food you now exclude')
    expect(text).toContain('Peanut noodles')
    expect(text).not.toContain('No planned meal ingredients')
  })

  it('shows no warning without such meals', async () => {
    const text = await mountList({ items: [], excludedMeals: [], totals: {} })

    expect(text).toContain('No planned meal ingredients')
    expect(text).not.toContain('now exclude')
  })

  async function mountWithAnswers() {
    const answers: Array<{ resolve: (value: object) => void; reject: (e: Error) => void }> = []
    const fetch = vi.fn(
      (..._args: any[]) =>
        new Promise((resolve, reject) => {
          answers.push({ resolve, reject })
        })
    )
    vi.stubGlobal('$fetch', fetch)
    const wrapper = await mountSuspended(GroceryListModal, {
      props: { open: false, weekStart: '2026-07-20', weekEnd: '2026-07-26' },
      global: {
        stubs: { UModal: { template: '<div><slot name="body" /></div>' }, UTabs: true, UIcon: true }
      }
    })
    await wrapper.setProps({ open: true })
    return { wrapper, answers, fetch }
  }

  it('keeps the list of the chosen range when an older answer arrives last', async () => {
    const { wrapper, answers, fetch } = await mountWithAnswers()
    ;(wrapper.vm as any).groceryRange = '24h'
    await flushPromises()
    expect(fetch.mock.calls[1]![1].query).toEqual({ hours: 24 })

    const listOf = (ingredient: string, quantity: number) => ({
      items: [{ ingredient, unit: 'cup', quantity, sourceMeals: [] }],
      totals: { ingredients: 1, meals: 1 }
    })
    answers[1]!.resolve(listOf('Honey', 0.04))
    await flushPromises()
    answers[0]!.resolve(listOf('Rice', 3))
    await flushPromises()

    expect(wrapper.text()).toContain('Honey')
    expect(wrapper.text()).toContain('0.04 cup')
    expect(wrapper.text()).not.toContain('Rice')
  })

  it('does not call a failed list empty', async () => {
    const { wrapper, answers } = await mountWithAnswers()
    answers[0]!.reject(new Error('offline'))
    await flushPromises()

    expect(wrapper.find('[data-testid="grocery-failed"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('No planned meal ingredients')
  })

  it('lets the amounts written as words of a whole week wrap', async () => {
    const written = Array.from({ length: 14 }, () => 'to taste')
    const { wrapper, answers } = await mountWithAnswers()
    answers[0]!.resolve({
      items: [{ ingredient: 'Salt', unit: '', quantity: 0, writtenQuantities: written }],
      totals: { ingredients: 1, meals: 14 }
    })
    await flushPromises()

    const amount = wrapper.findAll('li span').at(-1)!
    expect(amount.text()).toBe(written.join(' + '))
    expect(amount.classes()).not.toContain('whitespace-nowrap')
  })
})
