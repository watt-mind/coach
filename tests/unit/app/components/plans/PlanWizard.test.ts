// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import PlanWizard from '../../../../../app/components/plans/PlanWizard.vue'
import { useUserStore } from '../../../../../app/stores/user'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = (key: string) => key
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

const mountWizard = async (profile: Record<string, unknown> | null) => {
  useUserStore().profile = profile as any
  const wrapper = await mountSuspended(PlanWizard, { shallow: true })
  return wrapper.vm as any
}

describe('PlanWizard defaults for a new athlete', () => {
  beforeEach(() => {
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ goals: [] }))
    vi.useFakeTimers({ now: new Date('2026-03-02T12:00:00Z'), toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('adds whole UTC weeks across the spring clock change', async () => {
    const vm = await mountWizard(null)
    vm.selectGoal({ id: 'goal' })
    vm.startDate = '2026-03-02'
    vm.durationWeeks = 6
    await vm.initializePlan()
    expect(globalThis.$fetch).toHaveBeenCalledWith(
      '/api/plans/initialize',
      expect.objectContaining({
        body: expect.objectContaining({ endDate: '2026-04-13T00:00:00.000Z' })
      })
    )
  })

  it.each([
    [{ age: 52 }, 3],
    [{ age: 30 }, 4],
    [{ age: null }, 4]
  ])('picks the recovery rhythm from the age in %j', async (profile, rhythm) => {
    expect((await mountWizard(profile)).recoveryRhythm).toBe(rhythm)
  })

  it('recommends blocks for a linked event six weeks away', async () => {
    const vm = await mountWizard(null)
    vm.selectGoal({
      id: 'goal-1',
      eventDate: null,
      targetDate: '2026-04-13T00:00:00.000Z',
      events: [{ date: '2026-04-13T00:00:00.000Z' }]
    })
    vm.recommendStrategy()

    expect(vm.strategy).toBe('BLOCK')
  })

  it('counts the weeks to the event from the chosen start date', async () => {
    const vm = await mountWizard(null)
    vm.selectGoal({
      id: 'goal-1',
      eventDate: null,
      targetDate: '2026-05-11T00:00:00.000Z',
      events: [{ date: '2026-05-11T00:00:00.000Z' }]
    })
    vm.startDate = '2026-03-30'
    vm.recommendStrategy()

    expect(vm.strategy).toBe('BLOCK')
  })
})

describe('PlanWizard existing workouts and instructions (CW-1413)', () => {
  const fetchMock = vi.fn()
  let answerWorkouts: () => Promise<unknown>

  beforeEach(() => {
    answerWorkouts = async () => [{ id: 'w1' }, { id: 'w2' }, { id: 'w3' }]
    fetchMock.mockReset().mockImplementation(async (url: string) => {
      if (url === '/api/planned-workouts') return answerWorkouts()
      return { goals: [] }
    })
    vi.stubGlobal('$fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  const mountWithPlan = async () => {
    const vm = await mountWizard(null)
    vm.generatedPlan = {
      id: 'plan-1',
      startDate: '2026-03-02T00:00:00.000Z',
      blocks: [{ id: 'b1', name: 'Base', startDate: '2026-03-02', durationWeeks: 4 }]
    }
    return vm
  }

  it('keeps the workouts left out when the step is opened again', async () => {
    const vm = await mountWithPlan()
    vm.step = 4
    await vi.waitFor(() => expect(vm.anchorWorkoutIds).toEqual(['w1', 'w2', 'w3']))
    vm.toggleAnchor('w1')
    vm.toggleAnchor('w2')
    vm.step = 5
    await nextTick()

    answerWorkouts = async () => [{ id: 'w1' }, { id: 'w2' }, { id: 'w3' }, { id: 'new' }]
    vm.step = 4
    await vi.waitFor(() => expect(vm.independentWorkouts).toHaveLength(4))

    expect(vm.anchorWorkoutIds).toEqual(['w3', 'new'])
  })

  it('does not keep what the running plan generated (CW-1430)', async () => {
    const ofPlan = { trainingWeekId: 'week-1', managedBy: 'COACH_WATTS' }
    answerWorkouts = async () => [
      { id: 'generated', ...ofPlan },
      { id: 'done', ...ofPlan, completed: true },
      { id: 'own', ...ofPlan, managedBy: 'USER' },
      { id: 'independent', ...ofPlan, trainingWeekId: null }
    ]
    const vm = await mountWithPlan()
    vm.step = 4

    await vi.waitFor(() => expect(vm.anchorWorkoutIds).toEqual(['done', 'own', 'independent']))
    expect(vm.independentWorkouts).toHaveLength(3)
  })

  it('says that the lookup failed and keeps the choice for the next try', async () => {
    const vm = await mountWithPlan()
    vm.step = 4
    await vi.waitFor(() => expect(vm.anchorWorkoutIds).toHaveLength(3))
    vm.toggleAnchor('w1')

    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    const answer = answerWorkouts
    answerWorkouts = async () => Promise.reject(new Error('offline'))
    await vm.fetchIndependentWorkouts()
    expect(vm.workoutsFailed).toBe(true)
    expect(vm.anchorWorkoutIds).toEqual([])

    answerWorkouts = answer
    await vm.fetchIndependentWorkouts()
    expect(vm.workoutsFailed).toBe(false)
    expect(vm.anchorWorkoutIds).toEqual(['w2', 'w3'])
  })

  it('waits for the lookup before it goes on', async () => {
    let finish = (_workouts: unknown) => {}
    answerWorkouts = () => new Promise((resolve) => (finish = resolve))
    useUserStore().profile = null as any
    const wrapper = await mountSuspended(PlanWizard, { shallow: true })
    const vm = wrapper.vm as any
    vm.step = 4
    await nextTick()
    await nextTick()
    const next = () => wrapper.findAllComponents({ name: 'UButton' }).at(-1)!
    expect(next().props('disabled')).toBe(true)

    finish([])
    await vi.waitFor(() => expect(next().props('disabled')).toBe(false))
  })

  it('activates the plan with the instructions', async () => {
    const vm = await mountWithPlan()
    vm.customInstructions = 'No training on Wednesdays'
    await vm.confirmPlan()

    const call = fetchMock.mock.calls.find(([url]) => url === '/api/plans/plan-1/activate')
    expect(call![1].body.customInstructions).toBe('No training on Wednesdays')
  })

  it.each([
    [{ events: [{ type: 'Run', date: '2026-05-11' }] }, ['Run']],
    [{ events: [{ type: 'Triathlon', date: '2026-05-11' }] }, ['Ride', 'Run', 'Swim']],
    [{ eventType: 'Marathon' }, ['Run']],
    [{ metric: '5k Pace (min/km)' }, ['Run']],
    [{ metric: 'FTP (Watts)' }, ['Ride']]
  ])('starts with the sports of the goal %j', async (goal, types) => {
    const vm = await mountWizard(null)
    vm.selectGoal({ id: 'goal-1', ...goal })
    expect(vm.selectedActivityTypes).toEqual(types)
  })

  it('keeps the sports the athlete chose when the goal changes', async () => {
    const vm = await mountWizard(null)
    vm.toggleActivityType('Swim')
    vm.selectGoal({ id: 'goal-1', eventType: 'Marathon' })
    expect(vm.selectedActivityTypes).toEqual(['Ride', 'Swim'])
  })
})

describe('PlanWizard goals and late answers (CW-1428)', () => {
  const fetchMock = vi.fn()
  const goalA = { id: 'goal-a', title: 'A' }
  const goalB = { id: 'goal-b', title: 'B' }
  let answerGoals: () => Promise<unknown>
  let initializations: Array<{ resolve: (value: unknown) => void; reject: (e: unknown) => void }>

  beforeEach(() => {
    initializations = []
    answerGoals = async () => ({ goals: [goalA, goalB] })
    fetchMock.mockReset().mockImplementation((url: string) => {
      if (url === '/api/goals') return answerGoals()
      if (url === '/api/plans/initialize') {
        return new Promise((resolve, reject) => initializations.push({ resolve, reject }))
      }
      if (url === '/api/planned-workouts') {
        return Promise.resolve([
          { id: 'open', completionStatus: 'PENDING' },
          { id: 'skipped', completionStatus: 'SKIPPED' }
        ])
      }
      return Promise.resolve({ blockJobs: [{ blockId: 'b1', jobId: 'j1' }] })
    })
    vi.stubGlobal('$fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('drops the plan of a goal that is no longer selected', async () => {
    const vm = await mountWizard(null)
    vm.selectGoal(goalA)
    vm.step = 2
    const first = vm.initializePlan()
    vm.step = 1
    vm.selectGoal(goalB)
    expect(vm.initializing).toBe(false)
    vm.step = 2
    const second = vm.initializePlan()

    initializations[0]!.resolve({ plan: { id: 'plan-a', blocks: [] } })
    await first
    expect(vm.step).toBe(2)
    expect(vm.generatedPlan).toBeNull()
    expect(vm.initializing).toBe(true)
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/plans/plan-a/abandon',
      expect.objectContaining({ body: { draftOnly: true } })
    )

    initializations[1]!.resolve({ plan: { id: 'plan-b', blocks: [] } })
    await second
    expect(vm.step).toBe(3)
    expect(vm.generatedPlan.id).toBe('plan-b')
  })

  it('offers no skipped workout to keep', async () => {
    const vm = await mountWizard(null)
    vm.generatedPlan = { id: 'p', blocks: [{ startDate: '2026-03-02', durationWeeks: 4 }] }
    await vm.fetchIndependentWorkouts()
    expect(vm.anchorWorkoutIds).toEqual(['open'])
    expect(vm.independentWorkouts).toHaveLength(1)
  })

  it('tells a failed lookup from no goals, and selects the created goal after a retry', async () => {
    const vm = await mountWizard(null)
    await vi.waitFor(() => expect(vm.goals).toHaveLength(2))
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    const answer = answerGoals
    answerGoals = () => Promise.reject(new Error('offline'))
    vm.onGoalCreated({ id: 'goal-b' })
    await vi.waitFor(() => expect(vm.goalsFailed).toBe(true))

    answerGoals = answer
    await vm.fetchGoals()
    expect(vm.goalsFailed).toBe(false)
    expect(vm.selectedGoal.id).toBe('goal-b')
  })

  it('hands over the jobs of the blocks', async () => {
    const wrapper = await mountSuspended(PlanWizard, { shallow: true })
    const vm = wrapper.vm as any
    vm.generatedPlan = { id: 'plan-1', blocks: [] }
    vm.anchorWorkoutIds = ['open']
    await vm.confirmPlan()
    expect(wrapper.emitted('plan-created')![0]![1]).toEqual({
      blockJobs: [{ blockId: 'b1', jobId: 'j1' }],
      anchorWorkoutIds: ['open']
    })
  })
})
