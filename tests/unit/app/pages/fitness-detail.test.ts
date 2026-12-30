// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import FitnessDetail from '../../../../app/pages/fitness/[id].vue'

mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }))
mockNuxtImport('useUserRunsState', () => () => ({
  onTaskCompleted: vi.fn(),
  onTaskFailed: vi.fn()
}))
mockNuxtImport('useRoute', () => () => ({ params: { id: 'day' } }))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: ref((key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

afterEach(() => vi.unstubAllGlobals())

it.each([
  [0, true],
  [null, false]
])(
  'shows sleep for a recorded zero but not a missing night (%s hours)',
  async (sleepHours, shown) => {
    const day = { id: 'day', date: '2026-05-01', sleepHours, sleepSecs: 0 }
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue(day))
    const wrapper = await mountSuspended(FitnessDetail, { shallow: true })
    await flushPromises()
    const page = wrapper.vm as any

    expect(page.wellness.id).toBe('day')
    expect(page.hasSleep).toBe(shown)
    expect(page.summaryMetrics.some((metric: any) => metric.key === 'sleepHours')).toBe(shown)
  }
)
