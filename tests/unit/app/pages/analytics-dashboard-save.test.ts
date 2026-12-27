// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Page from '../../../../app/pages/analytics/index.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const translate = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

const dashboard = {
  id: 'dashboard-1',
  name: 'Main',
  layout: [{ instanceId: 'w1' }],
  scope: { target: 'self' },
  dateRange: { type: 'rolling', value: '90d' }
}

describe('analytics dashboard autosave', () => {
  afterEach(() => vi.useRealTimers())

  it('sends only the date range when only that was changed', async () => {
    const fetchMock = vi.fn(async (url: string, _options?: any): Promise<any> => {
      return url === '/api/analytics/dashboards' ? [dashboard] : []
    })
    vi.stubGlobal('$fetch', fetchMock)
    const wrapper = await mountSuspended(Page, { shallow: true })
    await flushPromises()
    vi.useFakeTimers()

    ;(wrapper.vm as any).applyQuickRange('30d')
    await vi.advanceTimersByTimeAsync(1100)

    const saves = fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST')
    expect(saves.map(([, options]) => options.body)).toEqual([
      { id: 'dashboard-1', dateRange: { type: 'rolling', value: '30d' } }
    ])
  })
})
