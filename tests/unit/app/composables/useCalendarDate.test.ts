// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { reactive, ref } from 'vue'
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
