// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PlanDashboard from '../../../../app/components/plans/PlanDashboard.vue'

const { toastAdd, completed, failed, failureStatuses } = vi.hoisted(() => ({
  failureStatuses: new Map<string, string[] | undefined>(),
  toastAdd: vi.fn(),
  completed: new Map<string, (run: any) => Promise<void>>(),
  failed: new Map<string, (run: any) => Promise<void>>()
}))

vi.mock('@tolgee/vue', async () => {
  const messages: Record<string, string> = (await import('../../../../app/i18n/en/plans.json'))
    .default
  const t = (key: string) => messages[key] ?? key
  return {
    useTranslate: () => ({ t: Object.assign(t, { value: t }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

mockNuxtImport('useToast', () => () => ({ add: toastAdd }))
mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }))
mockNuxtImport('useUserRunsState', () => () => ({
  onTaskCompleted: (id: string, callback: any) => completed.set(id, callback),
  onTaskFailed: (id: string, callback: any, options?: { statuses?: string[] }) => {
    failed.set(id, callback)
    failureStatuses.set(id, options?.statuses)
  }
}))

describe('PlanDashboard generation results', () => {
  beforeEach(async () => {
    toastAdd.mockClear()
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
    await mountSuspended(PlanDashboard, {
      shallow: true,
      props: { plan: { id: 'plan-1', blocks: [] } }
    })
  })

  it('shows the translated training focus of the selected block', async () => {
    const week = { id: 'w', startDate: '2026-12-21', endDate: '2026-12-27', workouts: [] }
    const block = { id: 'b', primaryFocus: 'SWEET_SPOT', weeks: [week] }
    const wrapper = await mountSuspended(PlanDashboard, {
      shallow: true,
      props: { plan: { id: 'p', blocks: [block] } }
    })
    const vm = wrapper.vm as any
    vm.selectedBlockId = block.id
    vm.selectedWeekId = week.id
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('Sweet spot')
  })

  it('loads every independent workout of the week', async () => {
    const request = vi.fn().mockResolvedValue([])
    vi.stubGlobal('$fetch', request)
    const wrapper = await mountSuspended(PlanDashboard, {
      shallow: true,
      props: {
        plan: {
          id: 'plan-1',
          blocks: [
            {
              id: 'block',
              weeks: [{ id: 'week', startDate: '2026-12-21', endDate: '2026-12-27', workouts: [] }]
            }
          ]
        }
      }
    })
    const vm = wrapper.vm as any
    vm.selectedBlockId = 'block'
    vm.selectedWeekId = 'week'
    vm.showIndependentWorkouts = true

    await vi.waitFor(() =>
      expect(request).toHaveBeenCalledWith('/api/planned-workouts', expect.anything())
    )
    const [, options] = request.mock.calls.find(([url]) => url === '/api/planned-workouts')!
    expect(options.query).not.toHaveProperty('limit')
  })

  it('reports a failed recalculation as failed, with its reason', async () => {
    await failed.get('adapt-training-plan')!({ error: { message: 'Workouts were kept.' } })
    expect(toastAdd).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: 'Adaptation failed', description: 'Workouts were kept.' })
    )
  })

  it.each(['generate-training-block', 'adapt-training-plan', 'generate-weekly-plan'])(
    'hears of a cancelled %s run, without reporting a failure',
    async (task) => {
      expect(failureStatuses.get(task)).toEqual(expect.arrayContaining(['CANCELED', 'TIMED_OUT']))
      await failed.get(task)!({ status: 'CANCELED' })
      expect(toastAdd).not.toHaveBeenCalled()
    }
  )

  it('does not report an updated plan when weekly generation saved nothing', async () => {
    await completed.get('generate-weekly-plan')!({
      output: { success: false, reason: 'QUOTA_EXCEEDED' }
    })
    expect(toastAdd).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: 'Plan not updated', color: 'error' })
    )
  })

  it.each(['generate-training-block', 'generate-weekly-plan'])(
    'says neutrally that a skipped %s run generated nothing',
    async (task) => {
      await completed.get(task)!({ output: { success: true, skipped: true } })
      expect(toastAdd).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ title: 'No workouts generated', color: 'neutral' })
      )
    }
  )

  it('leaves the message to the later request that replaced a run (CW-1516)', async () => {
    await completed.get('generate-weekly-plan')!({
      output: { success: false, skipped: true, reason: 'SUPERSEDED' }
    })
    expect(toastAdd).not.toHaveBeenCalled()
  })

  it('does not call a plan ended that was only changed (CW-1596)', async () => {
    await completed.get('generate-weekly-plan')!({
      output: { success: false, skipped: true, reason: 'PLAN_CHANGED' }
    })
    expect(toastAdd).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ description: expect.stringContaining('The plan was changed') })
    )
  })

  it('reports a generated block', async () => {
    await completed.get('generate-training-block')!({ output: { success: true } })
    expect(toastAdd).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: 'Block generated' })
    )
  })

  it('reports an updated plan when weekly generation succeeded', async () => {
    await completed.get('generate-weekly-plan')!({ output: { success: true } })
    expect(toastAdd).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: 'Plan updated' })
    )
  })
})

it('moves a workout past another one of its day (CW-1410)', async () => {
  const fetchMock = vi.fn().mockResolvedValue([])
  vi.stubGlobal('$fetch', fetchMock)
  toastAdd.mockClear()
  const day = (date: number) => `2026-03-${date}T00:00:00.000Z`
  const workouts = [
    { id: 'morning', date: day(16) },
    { id: 'evening', date: day(16) },
    { id: 'tuesday', date: day(17) }
  ]
  const week = { id: 'week-1', weekNumber: 1, startDate: day(16), endDate: day(22), workouts }
  const wrapper = await mountSuspended(PlanDashboard, {
    shallow: true,
    props: {
      plan: { id: 'plan-1', blocks: [{ id: 'block-1', type: 'BASE', weeks: [week] }] } as any
    }
  })
  const vm = wrapper.vm as any
  vm.selectedBlockId = 'block-1'
  vm.selectedWeekId = 'week-1'

  expect(vm.findStepTarget(1, -1)).toBeUndefined()
  await vm.moveWorkout('morning', vm.visibleWorkouts[1])
  expect(toastAdd).not.toHaveBeenCalled()

  await vm.moveByStep(0, 1)
  const moves = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/move'))
  expect(moves).toEqual([
    [
      '/api/workouts/planned/morning/move',
      {
        method: 'POST',
        body: { targetDate: day(17), targetWorkoutId: 'tuesday', sourceDate: day(16) }
      }
    ]
  ])
})

it('saves a changed weekly volume but ignores an emptied field (CW-1196)', async () => {
  const fetchMock = vi.fn().mockResolvedValue([])
  vi.stubGlobal('$fetch', fetchMock)
  const week = { id: 'week-1', weekNumber: 1, volumeTargetMinutes: 480, tssTarget: 240 }
  const wrapper = await mountSuspended(PlanDashboard, {
    shallow: true,
    props: {
      plan: {
        id: 'plan-1',
        blocks: [
          {
            id: 'block-1',
            name: 'Base',
            type: 'BASE',
            durationWeeks: 1,
            startDate: '2026-03-16T00:00:00Z',
            weeks: [
              {
                ...week,
                startDate: '2026-03-16T00:00:00Z',
                endDate: '2026-03-22T00:00:00Z',
                workouts: []
              }
            ]
          }
        ]
      }
    }
  })
  const vm = wrapper.vm as any
  vm.selectedBlockId = 'block-1'
  vm.selectedWeekId = 'week-1'
  fetchMock.mockClear()

  await vm.updateWeekVolume('')
  expect(fetchMock).not.toHaveBeenCalled()
  await vm.updateWeekVolume(6)
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/plans/weeks/week-1',
    expect.objectContaining({ body: { volumeTargetMinutes: 360 } })
  )
})

it('shows a week of a new plan before its workouts are loaded (CW-1413)', async () => {
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
  const week = {
    id: 'week-1',
    weekNumber: 1,
    startDate: '2026-03-16T00:00:00Z',
    endDate: '2026-03-22T00:00:00Z',
    volumeTargetMinutes: 450,
    tssTarget: 300
  }
  const block = {
    id: 'block-1',
    name: 'Base',
    type: 'BASE',
    durationWeeks: 1,
    startDate: '2026-03-16T00:00:00Z',
    weeks: [week]
  }
  const wrapper = await mountSuspended(PlanDashboard, {
    shallow: true,
    props: { plan: { id: 'plan-1', blocks: [block] } as any }
  })
  expect(wrapper.text()).toContain('No workouts')
})

describe('a week without sessions, and one with a skipped session (CW-1430)', () => {
  const session = (id: string, extra = {}) => ({
    id,
    date: '2099-03-16T00:00:00Z',
    type: 'Ride',
    durationSec: 3600,
    tss: 50,
    ...extra
  })
  const week = (id: string, extra = {}) => ({
    id,
    weekNumber: 1,
    startDate: '2099-03-16T00:00:00Z',
    endDate: '2099-03-22T00:00:00Z',
    volumeTargetMinutes: 60,
    tssTarget: 50,
    workouts: [] as unknown[],
    ...extra
  })
  const open = async (weeks: unknown[], request = vi.fn().mockResolvedValue([])) => {
    vi.stubGlobal('$fetch', request)
    const block = {
      id: 'block-1',
      name: 'Base',
      type: 'BASE',
      durationWeeks: weeks.length,
      startDate: '2099-03-16T00:00:00Z',
      weeks
    }
    const wrapper = await mountSuspended(PlanDashboard, {
      shallow: true,
      props: { plan: { id: 'plan-1', blocks: [block] } as any },
      global: { stubs: { UButton: { template: '<button><slot /></button>' } } }
    })
    const vm = wrapper.vm as any
    vm.selectedBlockId = 'block-1'
    vm.selectedWeekId = 'empty'
    await wrapper.vm.$nextTick()
    request.mockClear()
    const button = (label: string) => wrapper.findAll('button').find((b) => b.text() === label)
    return { wrapper, vm, request, button }
  }
  const full = week('full', { workouts: [session('ride')] })

  it('generates only the empty week, not its neighbours', async () => {
    const { request, button } = await open([full, week('empty')])
    await button('Generate workouts')!.trigger('click')
    expect(request.mock.calls).toEqual([
      [
        '/api/plans/generate-ai-week',
        { method: 'POST', timeout: 60_000, body: { blockId: 'block-1', weekId: 'empty' } }
      ]
    ])
  })

  it('sets up a whole phase that was never generated', async () => {
    const { request, button } = await open([week('other'), week('empty')])
    expect(button('Generate workouts')).toBeUndefined()
    await button('Set up this phase')!.trigger('click')
    expect(request).toHaveBeenCalledExactlyOnceWith('/api/plans/generate-block', expect.anything())
  })

  it('offers no generation for a week with 0 hours', async () => {
    const off = week('empty', { volumeTargetMinutes: 0, tssTarget: 0 })
    const { wrapper, vm, button } = await open([full, off])
    expect(wrapper.text()).toContain('planned with 0 hours')
    expect(button('Generate workouts')).toBeUndefined()
    expect(vm.weekMenu[0].map((item: any) => item.label)).not.toContain('Plan with AI')
  })

  it('leaves a skipped session out of the load of the week', async () => {
    const workouts = [session('a'), session('b', { completionStatus: 'SKIPPED' })]
    const { vm } = await open([week('empty', { workouts })])
    expect(vm.weekTotals).toMatchObject({ tss: 50, seconds: 3600 })
    expect(vm.weekExcess).toBeNull()
  })
})

describe('generating a whole week and late answers', () => {
  const day = (date: number) => `2099-03-${date}T00:00:00.000Z`
  const session = (id: string, extra = {}) => ({
    id,
    title: id,
    date: day(16),
    type: 'Ride',
    ...extra
  })
  const week = (id: string, workouts: unknown[] = []) => ({
    id,
    weekNumber: 1,
    startDate: day(16),
    endDate: day(22),
    volumeTargetMinutes: 60,
    tssTarget: 50,
    workouts
  })
  const open = async (weeks: unknown[], request = vi.fn().mockResolvedValue([])) => {
    vi.stubGlobal('$fetch', request)
    const block = {
      id: 'block-1',
      name: 'Base',
      type: 'BASE',
      durationWeeks: weeks.length,
      startDate: day(16),
      weeks
    }
    const wrapper = await mountSuspended(PlanDashboard, {
      shallow: true,
      props: { plan: { id: 'plan-1', blocks: [block] } as any }
    })
    const vm = wrapper.vm as any
    vm.showIndependentWorkouts = false
    vm.selectedBlockId = 'block-1'
    vm.selectedWeekId = 'a'
    await wrapper.vm.$nextTick()
    toastAdd.mockClear()
    return { wrapper, vm }
  }
  const run = (id: string, extra = {}) => ({ tags: [`planned-workout:${id}`], ...extra })
  const asked = (request: ReturnType<typeof vi.fn>) =>
    request.mock.calls
      .map(([url]) => String(url).match(/planned\/(.+)\/generate-structure/)?.[1])
      .filter(Boolean)

  it('keeps the selected workouts in the planning dialog until the week request succeeds', async () => {
    const request = vi.fn().mockResolvedValue([])
    const { vm } = await open([week('a')], request)
    vm.showAIPlanModal = true
    const pending = Promise.withResolvers<never>()
    request.mockReturnValueOnce(pending.promise)
    const sending = vm.generatePlanWithAI('Easy', ['ride'])
    expect(vm.showAIPlanModal).toBe(true)
    pending.reject(new Error('offline'))
    await sending
    expect(vm.showAIPlanModal).toBe(true)
    expect(vm.generatingWorkouts).toBe(false)
    await vm.generatePlanWithAI('Easy', ['ride'])
    expect(vm.showAIPlanModal).toBe(false)
  })

  it('makes room for the paywall when the quota is used up', async () => {
    const request = vi.fn().mockResolvedValue([])
    const { vm } = await open([week('a')], request)
    vm.showAIPlanModal = true
    request.mockRejectedValueOnce(Object.assign(new Error('Quota'), { statusCode: 429 }))
    await vm.generatePlanWithAI('Easy')
    expect(vm.showAIPlanModal).toBe(false)
    expect(vm.generatingWorkouts).toBe(false)
  })

  it('loads the independent sessions again after the week was generated', async () => {
    let rows = [session('old')]
    const request = vi.fn(async (url: string) => (url === '/api/planned-workouts' ? rows : []))
    const { wrapper, vm } = await open([week('a')], request)
    vm.showIndependentWorkouts = true
    await wrapper.vm.$nextTick()
    await new Promise((resolve) => setTimeout(resolve))

    rows = [session('old'), session('kept')]
    await completed.get('generate-weekly-plan')!({ output: { success: true } })
    await new Promise((resolve) => setTimeout(resolve))

    expect(vm.visibleWorkouts.map((w: any) => w.id)).toEqual(['old', 'kept'])
  })

  it('asks only for sessions whose row offers it', async () => {
    const request = vi.fn().mockResolvedValue([])
    const { vm } = await open(
      [
        week('a', [
          session('ride'),
          session('rest', { type: 'Rest' }),
          session('walk', { type: 'Active Recovery' }),
          session('skipped', { completionStatus: 'SKIPPED' }),
          session('done', { completed: true }),
          session('linked', { completionStatus: 'COMPLETED' })
        ])
      ],
      request
    )
    await vm.generateAllStructureForWeek()
    expect(asked(request)).toEqual(['ride'])
  })

  it('goes on after a failed request and settles cancelled runs', async () => {
    const request = vi.fn(async (url: string) => {
      if (url.includes('/two/')) throw Object.assign(new Error('gone'), { statusCode: 404 })
      return []
    })
    const ids = ['one', 'two', 'three', 'four']
    const { vm } = await open(
      [
        week(
          'a',
          ids.map((id) => session(id))
        )
      ],
      request
    )
    await vm.generateAllStructureForWeek()
    expect(asked(request)).toEqual(ids)
    expect([...vm.pendingBatchStructureWorkoutIds]).toEqual(['one', 'three', 'four'])

    await completed.get('generate-structured-workout')!(run('one', { output: { success: true } }))
    await failed.get('generate-structured-workout')!(run('three', { status: 'CANCELED' }))
    await completed.get('generate-structured-workout')!(run('four', { output: { success: true } }))

    expect(vm.generatingAllStructures).toBe(false)
    expect(toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Some workouts were not generated' })
    )
  })

  it('counts an overtaken run only once its steps are saved', async () => {
    const saved: Record<string, object> = {
      edited: { workout: { structuredWorkout: { steps: [{}] } } },
      gone: { workout: { structuredWorkout: null } },
      replaced: { workout: {}, structureGenerationInFlight: true }
    }
    const request = vi.fn(async (url: string) => saved[url.split('/planned/')[1] ?? ''] ?? [])
    const ids = Object.keys(saved)
    const { vm } = await open(
      [
        week(
          'a',
          ids.map((id) => session(id))
        )
      ],
      request
    )
    await vm.generateAllStructureForWeek()
    const complete = completed.get('generate-structured-workout')!
    for (const id of ids) await complete(run(id, { output: { success: false, stale: true } }))

    expect([...vm.pendingBatchStructureWorkoutIds]).toEqual(['replaced'])
    toastAdd.mockClear()
    await failed.get('generate-structured-workout')!(run('replaced', { status: 'CANCELED' }))
    expect(vm.generatingAllStructures).toBe(false)
    expect(toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Some workouts were not generated' })
    )
  })

  it('ends the batch when a run of another task replaced the generation', async () => {
    const answer = {
      workout: { structuredWorkout: null as any },
      structureGenerationInFlight: true
    }
    const request = vi.fn(async (url: string) => (url.endsWith('/planned/adjusted') ? answer : []))
    const { vm } = await open([week('a', [session('adjusted')])], request)
    await vm.generateAllStructureForWeek()

    vi.useFakeTimers()
    try {
      await completed.get('generate-structured-workout')!(
        run('adjusted', { output: { success: false, stale: true } })
      )
      expect(vm.generatingAllStructures).toBe(true)
      Object.assign(answer, {
        workout: { structuredWorkout: { steps: [{}] } },
        structureGenerationInFlight: false
      })
      await vi.advanceTimersByTimeAsync(15000)
      expect(vm.generatingAllStructures).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops at the quota, also when another request of its group failed first', async () => {
    const request = vi.fn(async (url: string) => {
      if (url.includes('/one/')) throw Object.assign(new Error('gone'), { statusCode: 404 })
      if (url.includes('/two/')) throw Object.assign(new Error('Quota'), { statusCode: 403 })
      return []
    })
    const ids = ['one', 'two', 'three', 'four']
    const { vm } = await open(
      [
        week(
          'a',
          ids.map((id) => session(id))
        )
      ],
      request
    )
    await vm.generateAllStructureForWeek()
    expect(asked(request)).toEqual(['one', 'two', 'three'])
    expect([...vm.pendingBatchStructureWorkoutIds]).toEqual(['three'])
  })

  it('does not list a removed session in the week opened meanwhile', async () => {
    let finish!: (value: unknown) => void
    const request = vi.fn((url: string) =>
      url.endsWith('/unlink') ? new Promise((resolve) => (finish = resolve)) : Promise.resolve([])
    )
    const { wrapper, vm } = await open([week('a', [session('ride')]), week('b')], request)
    vm.showIndependentWorkouts = true
    const unlinking = vm.unlinkWorkout(session('ride'))
    vm.selectedWeekId = 'b'
    await wrapper.vm.$nextTick()
    await new Promise((resolve) => setTimeout(resolve))
    finish({})
    await unlinking
    expect(vm.visibleWorkouts).toEqual([])
  })

  it('keeps the row busy when another workout finishes', async () => {
    const { vm } = await open([week('a', [session('mine')])])
    await vm.generateStructureForWorkout('mine')
    await completed.get('generate-structured-workout')!(run('other', { output: {} }))
    expect(vm.generatingStructureForWorkoutId).toBe('mine')
    await completed.get('generate-structured-workout')!(run('mine', { output: {} }))
    expect(vm.generatingStructureForWorkoutId).toBeNull()
  })

  it('drops the answer for a week that is no longer shown', async () => {
    const answers: ((rows: unknown[]) => void)[] = []
    const request = vi.fn(() => new Promise((resolve) => answers.push(resolve)))
    const { wrapper, vm } = await open([week('a'), week('b')], request)
    vm.showIndependentWorkouts = true
    await wrapper.vm.$nextTick()
    vm.selectedWeekId = 'b'
    await wrapper.vm.$nextTick()
    answers[1]!([session('of-b')])
    answers[0]!([session('of-a')])
    await new Promise((resolve) => setTimeout(resolve))
    expect(vm.visibleWorkouts.map((w: any) => w.id)).toEqual(['of-b'])
  })

  it('loads the independent sessions again when the week moved to other days', async () => {
    const request = vi.fn(async (..._args: any[]) => [session('own')])
    const { wrapper, vm } = await open([week('a')], request)
    vm.showIndependentWorkouts = true
    await new Promise((resolve) => setTimeout(resolve))
    expect(vm.visibleWorkouts).toHaveLength(1)

    request.mockResolvedValue([])
    const moved = { ...week('a'), startDate: day(23), endDate: day(29) }
    const { plan } = wrapper.props() as any
    await wrapper.setProps({ plan: { ...plan, blocks: [{ ...plan.blocks[0], weeks: [moved] }] } })
    expect(vm.visibleWorkouts).toHaveLength(0)
    expect(request.mock.lastCall![1].query).toMatchObject({ startDate: day(23), endDate: day(29) })
  })

  it('moves the independent session of a swap as well', async () => {
    const { wrapper, vm } = await open(
      [week('a', [session('planned')])],
      vi.fn(async (url: string) =>
        url === '/api/planned-workouts' ? [session('own', { date: day(18) })] : {}
      )
    )
    vm.showIndependentWorkouts = true
    await wrapper.vm.$nextTick()
    await new Promise((resolve) => setTimeout(resolve))
    await vm.moveWorkout('planned', vm.visibleWorkouts[1])
    expect(vm.visibleWorkouts.map((w: any) => [w.id, w.date])).toEqual([
      ['own', day(16)],
      ['planned', day(18)]
    ])
  })
})

describe('a week set to 0 hours (CW-1516)', () => {
  const open = async (session: object) => {
    const request = vi.fn().mockResolvedValue([])
    vi.stubGlobal('$fetch', request)
    const day = '2099-03-16T00:00:00Z'
    const week = {
      id: 'week-1',
      weekNumber: 1,
      startDate: day,
      endDate: '2099-03-22T00:00:00Z',
      volumeTargetMinutes: 60,
      tssTarget: 50,
      workouts: [{ id: 'ride', date: day, type: 'Ride', ...session }]
    }
    const block = { id: 'block-1', type: 'BASE', durationWeeks: 1, startDate: day, weeks: [week] }
    const wrapper = await mountSuspended(PlanDashboard, {
      shallow: true,
      props: { plan: { id: 'plan-1', blocks: [block] } as any }
    })
    const vm = wrapper.vm as any
    vm.selectedBlockId = 'block-1'
    vm.selectedWeekId = 'week-1'
    const saved = () =>
      request.mock.calls.filter(([url]) => url === '/api/plans/weeks/week-1').map(([, o]) => o.body)
    return { vm, saved }
  }

  it('asks before generated sessions are removed', async () => {
    const { vm, saved } = await open({ managedBy: 'COACH_WATTS' })
    await vm.updateWeekVolume(0)
    expect(vm.showWeekOffModal).toBe(true)
    expect(saved()).toEqual([])

    await vm.confirmWeekOff()
    expect(saved()).toEqual([{ volumeTargetMinutes: 0 }])
    expect(vm.showWeekOffModal).toBe(false)
  })

  it.each([{ managedBy: 'USER' }, { managedBy: 'COACH_WATTS', completed: true }])(
    'saves at once when only %j stays',
    async (session) => {
      const { vm, saved } = await open(session)
      await vm.updateWeekVolume(0)
      expect(vm.showWeekOffModal).toBe(false)
      expect(saved()).toEqual([{ volumeTargetMinutes: 0 }])
    }
  )
})

it('saves the targets of a week one after the other, in the order of the edits', async () => {
  const answers: (() => void)[] = []
  const request = vi.fn((url: string) =>
    url.startsWith('/api/plans/weeks/')
      ? new Promise<void>((resolve) => answers.push(resolve))
      : Promise.resolve([])
  )
  vi.stubGlobal('$fetch', request)
  const week = { id: 'week-1', startDate: '2099-03-16', endDate: '2099-03-22', workouts: [] }
  const block = { id: 'block-1', type: 'BASE', startDate: '2099-03-16', weeks: [week] }
  const wrapper = await mountSuspended(PlanDashboard, {
    shallow: true,
    props: { plan: { id: 'plan-1', blocks: [block] } as any }
  })
  const vm = wrapper.vm as any
  vm.selectedBlockId = 'block-1'
  vm.selectedWeekId = 'week-1'
  const sent = () =>
    request.mock.calls
      .filter(([url]) => url === '/api/plans/weeks/week-1')
      .map((call: any[]) => call[1].body)

  const hours = vm.updateWeekVolume(6)
  const tss = vm.updateWeekTss(330)
  await vi.waitFor(() => expect(answers).toHaveLength(1))
  expect(sent()).toEqual([{ volumeTargetMinutes: 360 }])

  answers[0]!()
  await vi.waitFor(() => expect(answers).toHaveLength(2))
  answers[1]!()
  await Promise.all([hours, tss])
  expect(sent()).toEqual([{ volumeTargetMinutes: 360 }, { tssTarget: 330 }])
})
