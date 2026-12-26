// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { defineComponent } from 'vue'
import { expect, it, vi } from 'vitest'
import FuelingCard from '../../../../app/components/dashboard/NutritionFuelingCard.vue'
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: Object.assign((key: string) => key, { value: (key: string) => key }) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

it.each(['journal', undefined])(
  'keeps the original food journal and day across midnight (%s)',
  async (id) => {
    const dialog = defineComponent({
      props: ['nutritionId', 'date', 'open', 'initialData'],
      render: () => null
    })
    const window = defineComponent({ emits: ['log'], render: () => null })
    const card = await mountSuspended(FuelingCard, {
      shallow: true,
      props: { nutrition: { id }, nutritionDate: '2026-07-31', activeFeed: null },
      global: { stubs: { NutritionFoodItemModal: dialog, NutritionNextFueling: window } }
    })
    card.getComponent(window).vm.$emit('log', { type: 'PRE_WORKOUT' })
    await card.setProps({ nutrition: { id: 'next' }, nutritionDate: '2026-08-01' })
    expect(card.getComponent(dialog).props()).toMatchObject({
      open: true,
      nutritionId: id,
      date: '2026-07-31'
    })
    card.getComponent(dialog).vm.$emit('update:open', false)
    card.getComponent(window).vm.$emit('log', { type: 'PRE_WORKOUT' })
    await card.vm.$nextTick()
    expect(card.getComponent(dialog).props()).toMatchObject({
      nutritionId: 'next',
      date: '2026-08-01',
      initialData: { mealType: 'breakfast', mealChosen: false }
    })
    card.getComponent(window).vm.$emit('log', { type: 'DAILY_BASE', slotName: 'Dinner' })
    await card.vm.$nextTick()
    expect(card.getComponent(dialog).props('initialData')).toEqual({
      mealType: 'dinner',
      mealChosen: true
    })
    card.unmount()
  }
)
