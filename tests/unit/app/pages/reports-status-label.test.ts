// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { defineComponent } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import ReportsPage from '../../../../app/pages/reports.vue'
import hu from '../../../../app/i18n/hu/report.json'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => {
    const t: any = (key: string) => (hu as Record<string, string>)[key] ?? key
    t.value = t
    return { t }
  },
  useTolgee: () => ({ value: { getLanguage: () => 'hu' } })
}))

const fetchReports = vi.hoisted(() => vi.fn())
const statuses = ['QUEUED', 'PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'ON_HOLD']

mockNuxtImport('useReportStore', () => () => ({
  status: 'success',
  generating: false,
  reports: statuses.map((status) => ({ id: status, type: 'CUSTOM', status })),
  hasMore: true,
  fetchReports
}))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))
mockNuxtImport('useFormat', () => () => ({
  formatDate: () => '',
  formatDateTime: () => ''
}))

const slots = (names: string[]) =>
  defineComponent({ template: names.map((name) => `<slot name="${name}" />`).join('') })

describe('reports page status badge', () => {
  it('shows the status in the reader language and keeps unknown values readable', async () => {
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
    const wrapper = await mountSuspended(ReportsPage, {
      shallow: true,
      global: {
        stubs: {
          UDashboardPanel: slots(['header', 'body']),
          UCard: slots(['default']),
          UButton: defineComponent({ name: 'UButton', template: '<button><slot/></button>' })
        }
      }
    })

    // The badge colour is chosen from the raw status, the text from the translation.
    const badges = wrapper.findAll('tbody span.rounded')
    expect(badges.map((badge) => badge.text())).toEqual([
      hu.lifecycle_pending,
      hu.lifecycle_pending,
      hu.lifecycle_processing,
      hu.lifecycle_completed,
      hu.lifecycle_failed,
      'On hold'
    ])
    expect(badges[3]!.classes()).toContain('text-success')
    const more = wrapper
      .findAllComponents({ name: 'UButton' })
      .find((button) => button.text() === hu.list_load_more)
    expect(more).toBeDefined()
    more!.vm.$emit('click')
    expect(fetchReports).toHaveBeenLastCalledWith(true)
    vi.unstubAllGlobals()
  })
})
