// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PlanPage from '../../../../app/pages/plan.vue'

const h = vi.hoisted(() => ({
  toast: vi.fn(),
  refresh: vi.fn(),
  track: vi.fn(),
  runs: null as any,
  data: null as any
}))
mockNuxtImport('useToast', () => () => ({ add: h.toast }))
mockNuxtImport('usePageData', () => async (key: string) => ({
  data: key === 'active-plan' ? h.data : ref(null),
  status: ref('success'),
  refresh: h.refresh
}))
vi.mock('../../../../app/composables/useUserRuns', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  trackStartedRun: h.track,
  useUserRuns: () => ({ runs: h.runs, isLoading: ref(false), refresh: vi.fn() })
}))
vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

enableAutoUnmount(afterEach)

const week = (extra = {}) => ({
  startDate: '2099-01-05',
  endDate: '2099-01-11',
  volumeTargetMinutes: 300,
  tssTarget: 200,
  workouts: [] as unknown[],
  ...extra
})
const block = (id: string, extra = {}) => ({ id, name: id, weeks: [week(extra)] })
const generated = { explanation: 'Base', workouts: [{ id: 'w' }] }
const run = (blockId: string, status: string) => ({
  id: `run-${blockId}`,
  taskIdentifier: 'generate-training-block',
  status,
  tags: [`training-block:${blockId}`]
})

const mount = async (blocks: unknown[], goalId: string | null = 'goal-1') => {
  h.data = ref({ plan: { id: 'plan-1', goalId, blocks } })
  const wrapper = await mountSuspended(PlanPage, { shallow: true })
  await flushPromises()
  return wrapper.vm as any
}
const ids = (vm: any) => vm.blocksToRetry.map((b: any) => b.id)

describe('plan page with blocks that were not generated (CW-1428)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.runs = ref([])
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('stops announcing generation once all empty blocks need a retry', async () => {
    const vm = await mount([block('b1')])
    vi.useFakeTimers()
    vm.onPlanCreated(h.data.value.plan, { blockJobs: [{ blockId: 'b1', jobId: 'run-b1' }] })
    h.runs.value = [run('b1', 'FAILED')]
    await vi.advanceTimersByTimeAsync(3000)
    expect(ids(vm)).toEqual(['b1'])
    expect(vm.isPolling).toBe(false)
  })

  it('offers only blocks without workouts and without a job', async () => {
    h.runs.value = [run('b2', 'QUEUED'), run('b3', 'FAILED')]
    const vm = await mount([block('b1', generated), block('b2'), block('b3'), block('b4')])
    expect(ids(vm)).toEqual(['b3', 'b4'])
  })

  it('leaves out weeks off, past blocks and plans without a goal', async () => {
    const off = block('off', { volumeTargetMinutes: 0, tssTarget: 0 })
    expect(ids(await mount([off, block('past', { endDate: '2020-01-05' })]))).toEqual([])
    expect(ids(await mount([block('b1')], null))).toEqual([])
  })

  it('generates just those blocks, around the workouts the athlete keeps', async () => {
    const request = vi.fn().mockResolvedValue({ jobId: 'job-2' })
    vi.stubGlobal('$fetch', request)
    const vm = await mount([block('b1', generated), block('b2')])
    vm.onPlanCreated(h.data.value.plan, { anchorWorkoutIds: ['anchor'] })
    await flushPromises()
    await vm.retryBlocks()

    expect(request.mock.calls).toEqual([
      [
        '/api/plans/generate-block',
        { method: 'POST', body: { blockId: 'b2', anchorWorkoutIds: ['anchor'] } }
      ]
    ])
    expect(h.track).toHaveBeenCalledWith('job-2', 'generate-training-block')
    h.runs.value = [{ ...run('b2', 'QUEUED'), id: 'job-2', tags: undefined }]
    expect(ids(vm)).toEqual([])
  })

  it('retries around the same workouts after a reload', async () => {
    const request = vi.fn().mockResolvedValue({ jobId: 'job-2' })
    vi.stubGlobal('$fetch', request)
    const first = await mount([block('b1', generated), block('b2')])
    first.onPlanCreated(h.data.value.plan, {
      anchorWorkoutIds: ['anchor'],
      leftOutWorkoutIds: ['left-out']
    })
    await flushPromises()

    const reloaded = await mount([block('b1', generated), block('b2')])
    await reloaded.retryBlocks()

    expect(request).toHaveBeenLastCalledWith('/api/plans/generate-block', {
      method: 'POST',
      body: { blockId: 'b2', anchorWorkoutIds: ['anchor'], leftOutWorkoutIds: ['left-out'] }
    })
  })

  it.each([
    ['page_first_workouts_ready', [block('b1', generated), block('b2')]],
    ['page_plan_populated', [block('b1', generated), block('b2', generated)]]
  ])('announces %s', async (description, blocks) => {
    const vm = await mount(blocks)
    vi.useFakeTimers()
    vm.onPlanCreated(h.data.value.plan, { blockJobs: [{ blockId: 'b1', jobId: 'j1' }] })
    await vi.advanceTimersByTimeAsync(3000)

    expect(h.toast).toHaveBeenLastCalledWith(expect.objectContaining({ description }))
  })
})

it('keeps the current plan while a new one is being made (CW-1430)', async () => {
  h.runs = ref([])
  const request = vi.fn()
  vi.stubGlobal('$fetch', request)
  h.data = ref({ plan: { id: 'plan-1', goalId: null, blocks: [] } })
  const wrapper = await mountSuspended(PlanPage, {
    shallow: true,
    global: {
      stubs: {
        UDashboardPanel: { template: '<div><slot name="body" /></div>' },
        UModal: {
          props: ['open', 'description'],
          template:
            '<div v-if="open">{{ description }}<slot name="body" /><slot name="footer" /></div>'
        },
        UButton: { template: '<button><slot /></button>' }
      }
    }
  })
  const vm = wrapper.vm as any
  vm.startNewPlan()
  await flushPromises()
  expect(wrapper.text()).toContain('page_archive_description')
  await wrapper
    .findAll('button')
    .find((button) => button.text() === 'page_create_plan')!
    .trigger('click')
  await flushPromises()

  expect(wrapper.text()).toContain('page_wizard_keeps_plan')
  expect(request.mock.calls.filter(([url]) => String(url).includes('/abandon'))).toEqual([])
  expect(vm.activePlan.id).toBe('plan-1')
  vi.unstubAllGlobals()
})
