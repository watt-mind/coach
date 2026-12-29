// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { expect, it } from 'vitest'
import Issue from '../../../../app/pages/admin/issues/[id].vue'
import Usage from '../../../../app/pages/admin/stats/llm/index.vue'

mockNuxtImport('useAdminStatsI18n', () => () => ({ tr: (key: string) => key }))
mockNuxtImport('useFormat', () => () => ({
  formatDateTime: () => 'Dec 28, 2026 3:14:36 PM',
  formatDate: () => 'Dec 28, 2026'
}))
mockNuxtImport('useFetch', () => (url: string | (() => string)) => {
  const createdAt = '2026-12-28T15:14:36Z'
  const path = typeof url === 'string' ? url : url()
  if (path.endsWith('/comments')) return { data: ref([]) }
  if (path.endsWith('/overview'))
    return {
      data: ref({
        usageByModel: [],
        usageByOperation: [],
        usageByTool: [],
        feedback: { summary: [], history: [] },
        recentUsage: [{ createdAt, operation: 'analyze_workout' }]
      })
    }
  return {
    data: ref({
      createdAt,
      updatedAt: createdAt,
      id: 'issue',
      userId: 'tester',
      status: 'OPEN',
      title: 'Calendar',
      user: { id: 'tester' }
    })
  }
})

it.each([
  ['issue', Issue],
  ['recent AI usage', Usage]
] as const)('shows the %s timestamp in the profile timezone', async (_, page) => {
  const wrapper = await mountSuspended(page, {
    shallow: true,
    global: {
      stubs: {
        UDashboardPanel: { template: '<div><slot name="body" /></div>' },
        UCard: { template: '<div><slot /></div>' }
      }
    }
  })
  expect(wrapper.text()).toContain('Dec 28, 2026 3:14:36 PM')
  wrapper.unmount()
})
