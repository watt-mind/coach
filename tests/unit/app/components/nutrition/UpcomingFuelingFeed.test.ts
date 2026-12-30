// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'

import UpcomingFuelingFeed from '../../../../../app/components/nutrition/UpcomingFuelingFeed.vue'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: Object.assign((key: string) => key, { value: (key: string) => key }) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

const window = (slotName: string, fields: object = {}) => ({
  type: 'DAILY_BASE',
  windowKey: `DAILY_BASE:${slotName.toLowerCase()}`,
  slotName,
  dateKey: '2026-03-10',
  startTime: '2026-03-10T12:00:00.000Z',
  endTime: '2026-03-10T13:00:00.000Z',
  targetCarbs: 57,
  ...fields
})

describe('UpcomingFuelingFeed', () => {
  it('leaves a meal chosen for another window at the same time out of a suggestion', async () => {
    const snack = window('Snack')
    const locked = window('Lunch', { isLocked: true, lockedMeal: { totals: { carbs: 50 } } })
    const wrapper = await mountSuspended(UpcomingFuelingFeed, {
      props: { windows: [locked, snack, window('Tea')] },
      shallow: true
    })
    const vm = wrapper.vm as any
    const day = vm.groupedDays[0]
    vm.emitSuggestion(day, day.windows[1])

    const [payload] = wrapper.emitted('suggest')![0] as any
    expect(payload.windowAssignments.map((entry: any) => entry.slotName)).toEqual(['Snack', 'Tea'])
  })

  it('suggests no meal for a window that is only for drinking', async () => {
    const wrapper = await mountSuspended(UpcomingFuelingFeed, {
      props: { windows: [] },
      shallow: true
    })
    const { canSuggest } = wrapper.vm as any

    expect(canSuggest(window('Ride', { targetCarbs: 0, targetProtein: 0 }))).toBe(false)
    expect(canSuggest(window('Lunch', { targetCarbs: 0, targetProtein: 30 }))).toBe(true)
  })

  it("does not count the next day's window of the same key as replaced", async () => {
    const meal = (carbs: number) => ({ isLocked: true, lockedMeal: { totals: { carbs } } })
    const own = window('Lunch', meal(50))
    // Eaten this evening, planned with tomorrow
    const next = window('Lunch', {
      ...meal(30),
      dateKey: '2026-03-11',
      eatingDateKey: '2026-03-10',
      startTime: '2026-03-10T22:00:00.000Z'
    })
    const wrapper = await mountSuspended(UpcomingFuelingFeed, {
      props: { windows: [own, next] },
      shallow: true
    })
    const vm = wrapper.vm as any
    vm.emitSuggestion(vm.groupedDays[0], own)

    const [payload] = wrapper.emitted('suggest')![0] as any
    expect(payload.currentAssignedCarbs).toBe(50)
  })
})
