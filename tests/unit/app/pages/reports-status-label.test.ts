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

const { fetchReports, generateReport } = vi.hoisted(() => ({
  fetchReports: vi.fn(),
  generateReport: vi.fn()
}))
const statuses = ['QUEUED', 'PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'ON_HOLD']

mockNuxtImport('useReportStore', () => () => ({
  status: 'success',
  generating: false,
  reports: statuses.map((status) => ({ id: status, type: 'CUSTOM', status })),
  hasMore: true,
  fetchReports,
  generateReport
}))
mockNuxtImport('navigateTo', () => vi.fn())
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

it('closes the settings of a custom report only once it has started (CW-1508)', async () => {
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
  const wrapper = await mountSuspended(ReportsPage, { shallow: true })
  const vm = wrapper.vm as any
  vm.openCustomReportConfig()
  generateReport.mockRejectedValueOnce(new Error('nothing to analyze'))
  await vm.handleCustomReport({})
  expect(vm.showConfigModal).toBe(true)

  const started = Promise.withResolvers<string>()
  generateReport.mockClear().mockReturnValueOnce(started.promise)
  const clicks = [vm.handleCustomReport({}), vm.handleCustomReport({})]
  started.resolve('r1')
  await Promise.all(clicks)
  expect(generateReport).toHaveBeenCalledOnce()
  expect(vm.showConfigModal).toBe(false)
  vi.unstubAllGlobals()
})

it('repeats a failed custom report under its id, and asks anew otherwise', async () => {
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
  const wrapper = await mountSuspended(ReportsPage, { shallow: true })
  const vm = wrapper.vm as any
  generateReport.mockReset().mockResolvedValue('r1')
  generateReport.mockRejectedValueOnce(new Error('offline'))
  await vm.handleCustomReport({ days: 7 })
  await vm.handleCustomReport({ days: 7 })
  await vm.handleCustomReport({ days: 7 })
  generateReport.mockRejectedValueOnce(new Error('offline'))
  await vm.handleCustomReport({ days: 14 })
  await vm.handleCustomReport({ days: 30 })
  const ids = generateReport.mock.calls.map((call) => call[2])
  expect(ids[0]).toEqual(expect.any(String))
  expect(ids[1]).toBe(ids[0])
  expect(new Set(ids.slice(1)).size).toBe(4)
  vi.unstubAllGlobals()
})

it('repeats a template report whose answer was lost under the same request id', async () => {
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
  generateReport.mockReset().mockRejectedValue(new Error('offline'))
  const vm = (await mountSuspended(ReportsPage, { shallow: true })).vm as any

  await vm.generateReport('LAST_3_WORKOUTS', 'template-1')
  await vm.generateReport('LAST_3_WORKOUTS', 'template-1')

  const ids = generateReport.mock.calls.map((call) => call[2])
  expect(ids[0]).toBeTruthy()
  expect(ids[1]).toBe(ids[0])
  vi.unstubAllGlobals()
})

it('returns to New report when the custom report configuration closes', async () => {
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
  const wrapper = await mountSuspended(ReportsPage, {
    attachTo: document.body,
    global: {
      stubs: {
        UDashboardPanel: slots(['header']),
        UDashboardNavbar: slots(['right']),
        ReportConfigModal: { template: '<button @click="$emit(\'close\')">Cancel</button>' }
      }
    }
  })
  try {
    const trigger = wrapper.get('button').element
    trigger.focus()
    trigger.click()
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeTruthy())
    const custom = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
      (button) => button.textContent?.includes(hu.type_custom)
    )!
    custom.focus()
    custom.click()
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain(hu.config_title)
    )
    const cancel = document.querySelector<HTMLButtonElement>('[role="dialog"] fieldset button')!
    cancel.click()
    await vi.waitFor(() => expect(document.activeElement === trigger).toBe(true))
  } finally {
    wrapper.unmount()
    vi.unstubAllGlobals()
  }
})
