// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import NutritionDay from '../../../../app/pages/nutrition/[id].vue'

const tasks = vi.hoisted(() => ({
  onTaskCompleted: vi.fn(),
  onTaskFailed: vi.fn(),
  toast: vi.fn()
}))
mockNuxtImport('useUserRunsState', () => () => tasks)
mockNuxtImport('useToast', () => () => ({ add: tasks.toast }))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: ref((key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

let state: any
beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubGlobal(
    '$fetch',
    vi.fn(async (url: string) =>
      url.startsWith('/api/calendar') ? [] : { id: 'n1', date: '2026-05-01' }
    )
  )
  const wrapper = await mountSuspended(NutritionDay, {
    shallow: true,
    route: '/nutrition/2026-05-01'
  })
  state = (wrapper.vm as any).$?.setupState
  state.nutrition = { id: 'n1', date: '2026-05-01' }
  state.analyzingNutrition = true
  tasks.toast.mockClear()
})
const completed = (run: object) => tasks.onTaskCompleted.mock.calls.at(-1)![1](run)

it('ignores the analysis of another day', async () => {
  await completed({ id: 'r', tags: ['user:u', 'nutrition:n2'], output: { success: true } })
  expect(state.analyzingNutrition).toBe(true)
  expect(tasks.toast).not.toHaveBeenCalled()
})

it('does not call a refused analysis a success', async () => {
  const output = { success: false, reason: 'QUOTA_EXCEEDED' }
  await completed({ id: 'r', tags: ['user:u', 'nutrition:n1'], output })
  expect(state.analyzingNutrition).toBe(false)
  expect(tasks.toast).not.toHaveBeenCalledWith(expect.objectContaining({ color: 'success' }))
})

it('stops waiting when the analysis was cancelled', async () => {
  const [, callback, options] = tasks.onTaskFailed.mock.calls.at(-1)!
  expect(options.statuses).toContain('CANCELED')
  await callback({ id: 'r', status: 'CANCELED', tags: ['nutrition:n1'] })
  expect(state.analyzingNutrition).toBe(false)
})
