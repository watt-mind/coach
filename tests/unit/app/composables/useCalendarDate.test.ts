// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { reactive, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { shiftCalendarMonth } from '../../../../app/utils/calendar'
import { expect, it, vi } from 'vitest'
import { useCalendarDate } from '../../../../app/composables/useCalendarDate'

const calendarRoute = reactive({
  query: { date: undefined as string | undefined, focus: 'week' },
  hash: '#plan'
})
mockNuxtImport('useRoute', () => () => calendarRoute)

it('only writes a date for user navigation and follows history back to an undated calendar', () => {
  const replace = vi.spyOn(useRouter(), 'replace').mockResolvedValue(undefined)
  const today = ref(new Date('2026-03-31'))
  const date = useCalendarDate(today)
  expect(date.value).toEqual(today.value)
  today.value = new Date('2026-04-01')
  expect(date.value).toEqual(today.value)
  expect(replace).not.toHaveBeenCalled()
  date.value = new Date('2026-05-01')
  expect(replace).toHaveBeenCalledWith({
    query: { focus: 'week', date: '2026-05-01' },
    hash: '#plan'
  })
  calendarRoute.query.date = '2026-05-01'
  today.value = new Date('2026-04-02')
  expect(date.value).toEqual(new Date('2026-05-01'))
  calendarRoute.query.date = undefined
  expect(date.value).toEqual(today.value)
  calendarRoute.query.date = '2026-02-31'
  expect(date.value).toEqual(today.value)
  expect(replace).toHaveBeenCalledTimes(1)
  replace.mockRestore()
})

it('advances every click before a delayed router guard finishes', async () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/activities', component: { template: '<div />' } }]
  })
  await router.push('/activities?date=2026-03-10')
  calendarRoute.query.date = '2026-03-10'
  router.afterEach((to, _, failure) => {
    if (!failure) calendarRoute.query.date = to.query.date as string | undefined
  })
  const replace = vi.spyOn(useRouter(), 'replace').mockImplementation(router.replace)
  const today = ref(new Date('2026-02-01'))
  const date = useCalendarDate(today)
  const removeGuard = router.beforeEach(
    () => new Promise<void>((resolve) => setTimeout(resolve, 200))
  )
  try {
    for (let i = 0; i < 3; i++) {
      date.value = shiftCalendarMonth(date.value, 1)
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(router.currentRoute.value.query.date).toBe('2026-03-10')
    expect(date.value).toEqual(new Date('2026-06-10'))
    await Promise.all(replace.mock.results.map((result) => result.value))
    expect(router.currentRoute.value.query.date).toBe('2026-06-10')
    removeGuard()
    await router.push('/activities')
    expect(date.value).toEqual(today.value)
    router.back()
    await vi.waitFor(() => expect(date.value).toEqual(new Date('2026-06-10')))
    router.forward()
    await vi.waitFor(() => expect(date.value).toEqual(today.value))
  } finally {
    removeGuard()
    replace.mockRestore()
  }
})
