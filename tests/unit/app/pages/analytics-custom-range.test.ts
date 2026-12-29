// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, expect, it, vi } from 'vitest'
import { clearNuxtData } from '#imports'
import Browse from '../../../../app/pages/analytics/browse.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const translate = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})
// 07:00 on 10 March in Tokyo, still 9 March in UTC
mockNuxtImport('useFormat', () => () => ({
  formatDateUTC: (date: string) => date.slice(0, 10),
  getUserLocalDate: () => new Date('2026-03-10T00:00:00Z')
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

it("starts a custom range on the athlete's day", async () => {
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
  const wrapper = await mountSuspended(Browse, { shallow: true })
  const vm = wrapper.vm as any

  vm.activateCustomRange()

  expect(vm.customStartDate).toBe('2026-02-09')
  expect(vm.customEndDate).toBe('2026-03-10')
  wrapper.unmount()
})

it('pins the chart that was selected when Pin was pressed', async () => {
  let loadDashboards: ((value: unknown[]) => void) | undefined
  let holdDashboards = false
  const fetchMock = vi.fn(async (url: string, options?: any): Promise<any> => {
    if (url === '/api/analytics/dashboards' && !options?.method && holdDashboards) {
      return new Promise((resolve) => (loadDashboards = resolve))
    }
    return []
  })
  vi.stubGlobal('$fetch', fetchMock)
  clearNuxtData()
  const wrapper = await mountSuspended(Browse, { shallow: true })
  const vm = wrapper.vm as any
  vm.selectedWidget = { id: 'pmc', name: 'PMC' }

  holdDashboards = true
  const pinned = vm.pinToDashboard()
  await vi.waitFor(() => expect(loadDashboards).toBeDefined())
  vm.selectedWidget = { id: 'weekly-load', name: 'Weekly load' }
  holdDashboards = false
  loadDashboards!([{ id: 'dashboard-1' }])
  await pinned

  const save = fetchMock.mock.calls.find(([, options]) => options?.body?.addWidgets)!
  expect(save[1].body.addWidgets[0].id).toBe('pmc')
  wrapper.unmount()
})

it('reuses a lost pin and gives a later deliberate pin a new instance', async () => {
  const pins: string[] = []
  vi.stubGlobal(
    '$fetch',
    vi.fn(async (url: string, options?: any) => {
      if (url !== '/api/analytics/dashboards') return []
      if (!options?.method) return [{ id: 'dashboard-1' }]
      pins.push(options.body.addWidgets[0].instanceId)
      if (pins.length === 1) throw new Error('lost response')
      return {}
    })
  )
  const wrapper = await mountSuspended(Browse, { shallow: true })
  const vm = wrapper.vm as any
  vm.selectedWidget = { id: 'pmc', name: 'PMC' }
  await nextTick()
  await vm.pinToDashboard()
  await vm.pinToDashboard()
  await vm.pinToDashboard()
  expect(pins).toHaveLength(3)
  expect(pins[0]).toEqual(expect.any(String))
  expect(pins[1]).toBe(pins[0])
  expect(pins[2]).not.toBe(pins[0])
  wrapper.unmount()
})

it('retries creation of the first dashboard with the same id when the list is still empty', async () => {
  const ids: string[] = []
  vi.stubGlobal(
    '$fetch',
    vi.fn(async (_url: string, options?: any) => {
      if (!options?.method) return []
      ids.push(options.body.creationId)
      throw new Error('lost response')
    })
  )
  const wrapper = await mountSuspended(Browse, { shallow: true })
  const vm = wrapper.vm as any
  vm.selectedWidget = { id: 'pmc', name: 'PMC' }
  await nextTick()
  await vm.pinToDashboard()
  await vm.pinToDashboard()
  expect(ids).toEqual([expect.any(String), ids[0]])
  wrapper.unmount()
})
