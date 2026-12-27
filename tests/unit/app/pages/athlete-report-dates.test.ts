// @vitest-environment nuxt
import { parseDate } from '@internationalized/date'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { expect, it, vi } from 'vitest'
import Athlete from '../../../../app/pages/profile/athlete.vue'

const clock = vi.hoisted(() => ({ timezone: 'Pacific/Auckland' }))
mockNuxtImport('useAuth', () => () => ({
  data: { value: { user: { timezone: clock.timezone } } }
}))
mockNuxtImport('useFetch', () => () => ({ data: ref(null), pending: ref(false), refresh: vi.fn() }))
mockNuxtImport('useUserRunsState', () => () => ({
  onTaskCompleted: vi.fn(),
  onTaskFailed: vi.fn()
}))
vi.mock('@tolgee/vue', async (original) => ({
  ...(await original<object>()),
  useTranslate: () => ({ t: ref((key: string) => key) })
}))

it('allows today in the athlete report picker when Auckland is already in January', async () => {
  clock.timezone = 'Pacific/Auckland'
  vi.useFakeTimers({ now: new Date('2026-12-31T11:30Z'), toFake: ['Date'] })
  try {
    const wrapper = await mountSuspended(Athlete, { shallow: true })
    expect((wrapper.vm as any).$.setupState.today.toString()).toBe('2027-01-01')
    wrapper.unmount()
  } finally {
    vi.useRealTimers()
  }
})

it('includes reports in the repeated final hour in Santiago', async () => {
  clock.timezone = 'America/Santiago'
  const wrapper = await mountSuspended(Athlete, { shallow: true })
  const state = (wrapper.vm as any).$.setupState
  await state.handleDateChange(parseDate('2027-04-03'))
  expect(state.queryParams.beforeDate).toBe('2027-04-04T03:59:59.999Z')
  wrapper.unmount()
})
