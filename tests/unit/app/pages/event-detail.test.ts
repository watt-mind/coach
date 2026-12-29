// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { ref } from 'vue'
import { it, expect, vi } from 'vitest'
import Detail from '../../../../app/pages/events/[id].vue'
vi.mock('@tolgee/vue', () => ({ useTranslate: () => ({ t: ref((key: string) => key) }) }))
mockNuxtImport('useRoute', () => () => ({
  params: { id: '91c00000-0000-4000-b000-000000000001' },
  query: {}
}))
mockNuxtImport('useLocalizedDate', () => () => ({
  formatLocalizedDateRange: () => '',
  formatLocalizedDate: () => ''
}))
const slot = { template: '<div><slot/></div>' }
async function page(request: any) {
  vi.stubGlobal('$fetch', request)
  const w = await mountSuspended(Detail, {
    shallow: true,
    global: {
      stubs: {
        NuxtLayout: slot,
        UDashboardPanel: { template: '<div><slot name="header"/><slot name="body"/></div>' },
        UDashboardNavbar: { template: '<div><slot name="right"/></div>' },
        UCard: slot,
        UBadge: slot
      }
    }
  })
  await flushPromises()
  return w
}
it('omits empty priority and deadline', async () => {
  const w = await page(
    vi.fn().mockResolvedValue({
      title: 'Race',
      date: '2026-07-01',
      priority: null,
      goals: [{ title: 'Finish', targetDate: null }]
    })
  )
  expect(w.text()).toContain('Finish')
  expect(w.text()).not.toMatch(/page_detail_priority|page_detail_goal_target/)
})
it('hides actions when the event failed to load', async () => {
  const w = await page(vi.fn().mockRejectedValue(new Error('offline')))
  expect(w.html()).toContain('page_detail_data_error')
  expect(w.html()).not.toMatch(/i-ph-trash-bold|i-ph-note-pencil-bold/)
})
it('names an archived goal as such', async () => {
  const goals = [{ id: 'goal', title: 'Finish', targetDate: null, status: 'ARCHIVED' }]
  const w = await page(vi.fn().mockResolvedValue({ title: 'Race', date: '2026-07-01', goals }))
  expect(w.html()).toContain('page_detail_status_archived')
  expect(w.html()).not.toContain('page_detail_status_active')
})

it('keeps the delete confirmation open when removing the race fails', async () => {
  const request = vi.fn().mockResolvedValue({ id: 'race', title: 'Race', date: '2026-07-01' })
  const vm = (await page(request)).vm as any
  vm.confirmDeleteEvent()
  request.mockRejectedValueOnce(new Error('offline'))
  await vm.deleteEvent()
  expect(vm.isDeleteModalOpen).toBe(true)
  expect(vm.deleting).toBe(false)
})
