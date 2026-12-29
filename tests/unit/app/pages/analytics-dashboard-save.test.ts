// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { clearNuxtData } from '#imports'
import Page from '../../../../app/pages/analytics/index.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const translate = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
mockNuxtImport('useToast', () => () => ({ add: toast }))

const dashboard = {
  id: 'dashboard-1',
  updatedAt: '2026-12-27T08:00:00.000Z',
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

  async function openPage(answer: (url: string, options?: any) => any) {
    const fetchMock = vi.fn(async (url: string, options?: any): Promise<any> => {
      return answer(url, options) ?? (url === '/api/analytics/dashboards' ? [dashboard] : [])
    })
    vi.stubGlobal('$fetch', fetchMock)
    clearNuxtData()
    const wrapper = await mountSuspended(Page, { shallow: true })
    await flushPromises()
    const saves = () =>
      fetchMock.mock.calls
        .filter(([url, options]) => url === '/api/analytics/dashboards' && options?.method)
        .map(([, options]) => options)
    return { wrapper, page: wrapper.vm as any, saves }
  }

  it('closes the confirmed dashboard dialog before the list refresh finishes', async () => {
    const list = Promise.withResolvers<unknown>()
    let saved = false
    const { page, wrapper } = await openPage((url, options) => {
      if (url !== '/api/analytics/dashboards') return
      if (options?.method === 'POST') {
        saved = true
        return { id: options.body.creationId }
      }
      if (saved) return list.promise
    })
    page.newDashboardName = 'Base'
    page.isNewDashboardModalOpen = true
    const saving = page.createDashboard()
    await flushPromises()
    try {
      expect(saved).toBe(true)
      expect(page.isNewDashboardModalOpen).toBe(false)
    } finally {
      list.resolve([dashboard])
      await saving
      wrapper.unmount()
    }
  })

  it('closes a confirmed rename while its refresh still orders later saves', async () => {
    const list = Promise.withResolvers<unknown>()
    let savesStarted = false
    const { page, wrapper, saves } = await openPage((url, options) => {
      if (url !== '/api/analytics/dashboards') return
      if (options?.method === 'POST') return { id: dashboard.id }
      if (savesStarted) return list.promise
    })
    savesStarted = true
    page.openRenameDashboard(dashboard.id)
    page.renameDashboardName = 'New name'
    const saving = page.saveDashboardRename()
    await flushPromises()
    try {
      expect(saves()).toHaveLength(1)
      expect(page.isRenameDashboardModalOpen).toBe(false)
      page.addWidget({ name: 'Load' })
      await flushPromises()
      expect(saves()).toHaveLength(1)
    } finally {
      savesStarted = false
      list.resolve([{ ...dashboard, name: 'New name' }])
      await saving
      await flushPromises()
      wrapper.unmount()
    }
    expect(saves()).toHaveLength(2)
    expect(saves()[1].body.name).toBe('New name')
  })

  it('sends a rename once when Enter repeats, keeping the draft on failure', async () => {
    const answer = Promise.withResolvers<never>()
    const { page, wrapper, saves } = await openPage((_url, options) => {
      if (options?.method === 'POST') return answer.promise
    })
    page.openRenameDashboard(dashboard.id)
    page.renameDashboardName = 'New name'
    const first = page.saveDashboardRename()
    const second = page.saveDashboardRename()
    await flushPromises()
    answer.reject(new Error('offline'))
    await Promise.all([first, second])
    expect(saves()).toHaveLength(1)
    expect(page.isRenameDashboardModalOpen).toBe(true)
    expect(page.renameDashboardName).toBe('New name')
    wrapper.unmount()
  })

  it('reuses the dashboard ID only until creation is confirmed', async () => {
    let lost = true
    const { page, saves, wrapper } = await openPage((_url, options) => {
      if (options?.method !== 'POST') return
      if (lost) throw new TypeError('Failed to fetch')
      return { id: options.body.creationId }
    })
    page.newDashboardName = 'Base'
    await page.createDashboard()
    lost = false
    await page.createDashboard()
    page.newDashboardName = 'Base'
    await page.createDashboard()

    const ids = saves().map((request) => request.body.creationId)
    expect(ids[0]).toBeTruthy()
    expect(ids[1]).toEqual(ids[0])
    expect(ids[2]).toBeTruthy()
    expect(ids[2]).not.toEqual(ids[0])
    wrapper.unmount()
  })

  it.each(['add', 'remove', 'rename', 'pin'])(
    'reports a failed widget %s once and retries the same draft on request',
    async (operation) => {
      let offline = true
      const { wrapper, page, saves } = await openPage((_url, options) => {
        if (options?.method === 'POST' && offline) throw new Error('offline')
      })
      onTestFinished(() => wrapper.unmount())
      toast.mockClear()
      vi.useFakeTimers()
      if (operation === 'add') page.addWidget({ name: 'Load' })
      if (operation === 'remove') page.removeWidget('w1')
      if (operation === 'rename') {
        page.openRenameWidget({ instanceId: 'w1', name: 'Training' })
        page.renameWidgetName = 'New name'
        page.saveWidgetRename()
      }
      if (operation === 'pin') page.pinCurrentScopeToWidget('w1')
      await vi.advanceTimersByTimeAsync(1500)

      expect(saves()).toHaveLength(1)
      expect(toast).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ title: 'hub_toast_save_failed', color: 'error' })
      )
      offline = false
      await toast.mock.calls[0]![0].actions[0].onClick()
      expect(saves()).toHaveLength(2)
      expect(saves()[1].body).toEqual(saves()[0].body)
    }
  )

  it('sends a new chart at once, in a request that outlives the page', async () => {
    const { wrapper, page, saves } = await openPage(() => undefined)
    page.addWidget({ name: 'Load' })
    await flushPromises()

    expect(saves()).toHaveLength(1)
    expect(saves()[0]).toMatchObject({ keepalive: true, body: { updatedAt: dashboard.updatedAt } })
    expect(saves()[0].body.layout).toHaveLength(2)
    wrapper.unmount()
  })

  it('waits while charts are being moved, and sends the last order when the page closes', async () => {
    const { wrapper, page, saves } = await openPage(() => undefined)
    for (const id of ['x', 'y', 'z']) {
      page.dashboardWidgets = [{ instanceId: id }, { instanceId: 'w1' }]
      await flushPromises()
    }
    expect(saves()).toHaveLength(0)

    window.dispatchEvent(new Event('pagehide'))
    await flushPromises()
    expect(saves()).toHaveLength(1)
    expect(saves()[0].body.layout[0]).toEqual({ instanceId: 'z' })
    wrapper.unmount()
  })

  it('shows the newer charts and says that the own change was refused', async () => {
    let changed = false
    const theirs = {
      ...dashboard,
      updatedAt: '2026-12-27T09:00:00.000Z',
      layout: [{ instanceId: 'theirs' }]
    }
    const { wrapper, page, saves } = await openPage((url, options) => {
      if (url !== '/api/analytics/dashboards') return
      if (options?.method === 'POST') {
        changed = true
        throw { data: { data: { code: 'DASHBOARD_CHANGED' } } }
      }
      return changed ? [theirs] : [dashboard]
    })
    page.addWidget({ name: 'Load' })
    await flushPromises()

    expect(page.dashboardWidgets).toEqual([{ instanceId: 'theirs' }])
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'hub_toast_changed_elsewhere' })
    )
    expect(saves()).toHaveLength(1)
    wrapper.unmount()
  })

  it('keeps the open dashboard and the old order when moving a tab fails', async () => {
    const second = { ...dashboard, id: 'dashboard-2', name: 'Second' }
    const { wrapper, page } = await openPage((url) => {
      if (url === '/api/analytics/dashboards/reorder') throw new Error('offline')
      if (url === '/api/analytics/dashboards') return [dashboard, second]
    })
    expect(page.activeDashboardId).toBe('dashboard-1')
    page.localTabs = [...page.localTabs].reverse()
    await page.onTabReorder()

    expect(page.localTabs.map((tab: any) => tab.id)).toEqual(['dashboard-1', 'dashboard-2'])
    expect(page.activeDashboardId).toBe('dashboard-1')
    wrapper.unmount()
  })
})

it('creates no dashboard with a blank name', async () => {
  const fetchMock = vi.fn(async (_url: string, _options?: any): Promise<any> => [])
  vi.stubGlobal('$fetch', fetchMock)
  clearNuxtData()
  const wrapper = await mountSuspended(Page, { shallow: true })
  await flushPromises()
  const vm = wrapper.vm as any
  vm.newDashboardName = '   '
  await vm.createDashboard()
  expect(fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST')).toEqual([])
  wrapper.unmount()
})
