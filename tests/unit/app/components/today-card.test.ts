// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import TrainingRecommendationCard from '../../../../app/components/dashboard/TrainingRecommendationCard.vue'
import MiniWorkoutChart from '../../../../app/components/workouts/MiniWorkoutChart.vue'
import NextFueling from '../../../../app/components/nutrition/NextFueling.vue'

vi.mock('@tolgee/vue', () => {
  const t = (key: string) => key
  ;(t as any).value = t
  return {
    useTranslate: () => ({ t }),
    useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
  }
})

const ride = { id: 'ride', type: 'Ride', title: 'Ride', completed: false }

async function mountCard() {
  const wrapper = await mountSuspended(TrainingRecommendationCard, {
    shallow: true,
    global: { renderStubDefaultSlot: true }
  })
  await flushPromises()
  return wrapper
}

describe('Today card', () => {
  beforeEach(() => {
    vi.stubGlobal(
      '$fetch',
      vi.fn(async () => null)
    )
    const store = useRecommendationStore()
    store.todayWorkouts = [ride]
    store.workoutsLoaded = true
    store.todayRecommendation = null
    useCheckinStore().currentCheckin = null
  })

  afterEach(() => vi.unstubAllGlobals())

  it('shows for a plan made by hand, without any connected app', async () => {
    const wrapper = await mountCard()
    expect(wrapper.find('[data-testid="today-answer"]').exists()).toBe(true)
  })

  it('shows on a day without a workout for an athlete with a plan and no data', async () => {
    useRecommendationStore().todayWorkouts = []
    const status = useState<any>('onboarding-status')
    status.value = { hasActivePlan: true }
    const wrapper = await mountCard()
    expect(wrapper.find('[data-testid="today-answer"]').exists()).toBe(true)
    status.value = null
  })

  it('closes the instructions at once and gives them back only after a failure', async () => {
    const wrapper = await mountCard()
    const vm = wrapper.vm as any
    let answer!: (taken: boolean) => void
    const store = useRecommendationStore()
    const generate = vi
      .spyOn(store, 'generateTodayRecommendation')
      .mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    for (const taken of [false, true]) {
      vm.showRefine = true
      const sent = vm.handleRefine('Sore calf')
      await flushPromises()
      expect(vm.showRefine).toBe(false)
      expect(vm.refineUnsent).toBe(true)
      answer(taken)
      await sent
      expect(vm.refineUnsent).toBe(!taken)
    }
    generate.mockRestore()
  })

  it('sends the instructions for the advice that was shown when it was opened', async () => {
    const store = useRecommendationStore()
    store.todayRecommendation = { id: 'seen', status: 'COMPLETED', recommendation: 'rest' }
    const generate = vi.spyOn(store, 'generateTodayRecommendation').mockResolvedValue(true)
    const vm = (await mountCard()).vm as any
    vm.openRefineModal()
    store.todayRecommendation = { ...store.todayRecommendation, id: 'newer' }
    await vm.handleRefine('Harder')
    expect(generate).toHaveBeenCalledWith('Harder', undefined, 'seen')
    generate.mockRestore()
  })

  it('survives that the advice is gone after accepting it failed', async () => {
    const store = useRecommendationStore()
    store.todayRecommendation = { id: 'seen', status: 'COMPLETED', recommendation: 'rest' }
    const accept = vi.spyOn(store, 'acceptRecommendation').mockImplementation(async () => {
      store.todayRecommendation = null
      return false
    })
    const vm = (await mountCard()).vm as any
    await expect(vm.handleAccept()).resolves.toBeUndefined()
    accept.mockRestore()
  })

  it('draws the chart with the saved settings of the sport', async () => {
    useRecommendationStore().todayWorkouts = [
      { ...ride, type: 'Run', structuredWorkout: { steps: [{}] } }
    ]
    const running = { types: ['Run'], thresholdPace: 4.2 }
    useUserStore().profile = { sportSettings: [running] } as any
    const wrapper = await mountCard()
    expect(wrapper.findComponent(MiniWorkoutChart).props('sportSettings')).toEqual(running)
    useUserStore().profile = null
  })

  it('says so when the check-in changed after the advice', async () => {
    useRecommendationStore().todayRecommendation = {
      status: 'COMPLETED',
      recommendation: 'proceed',
      reasoning: 'Go',
      createdAt: '2026-03-08T07:00:00Z',
      plannedWorkoutId: 'ride'
    }
    const checkin = useCheckinStore()
    const answered = { questions: [{ id: 'a', text: 'Sore?', answer: 'YES' }] }
    checkin.currentCheckin = { ...answered, updatedAt: '2026-03-08T06:00:00Z' }
    const wrapper = await mountCard()
    expect(wrapper.text()).not.toContain('training_recommendation_checkin_changed')

    checkin.currentCheckin = { ...answered, updatedAt: '2026-03-08T08:00:00Z' }
    await flushPromises()
    expect(wrapper.text()).toContain('training_recommendation_checkin_changed')
  })

  it('keeps the advice to rest after the session was skipped, without an accept button', async () => {
    const store = useRecommendationStore()
    store.todayRecommendation = {
      status: 'COMPLETED',
      recommendation: 'rest',
      reasoning: 'Your body needs a break',
      analysisJson: { suggested_modifications: { description: 'Rest', new_type: 'Rest' } },
      createdAt: '2026-03-08T07:00:00Z',
      plannedWorkoutId: 'ride'
    }
    const wrapper = await mountCard()
    expect(wrapper.text()).toContain('training_recommendation_accept_button')

    store.todayWorkouts = [{ ...ride, completionStatus: 'SKIPPED' }]
    await flushPromises()
    expect(wrapper.text()).toContain('Your body needs a break')
    expect(wrapper.text()).not.toContain('training_recommendation_accept_button')
  })

  it('shows a check-in with open questions as partly answered', async () => {
    useCheckinStore().currentCheckin = {
      questions: [
        { id: 'a', text: 'Sore?', answer: 'YES' },
        { id: 'b', text: 'Tired?' }
      ],
      userNotes: 'Legs'
    }
    const wrapper = await mountCard()
    expect(wrapper.text()).toContain('training_recommendation_checkin_partial_title')
    expect(wrapper.text()).toContain('Legs')
  })
})

describe('next fueling window', () => {
  afterEach(() => vi.useRealTimers())

  it('counts down and asks once for the next window when this one ends', async () => {
    vi.useFakeTimers({ now: new Date('2026-03-08T10:00:00Z') })
    const feed = {
      nextWindow: {
        type: 'PRE_WORKOUT',
        startTime: '2026-03-08T09:00:00Z',
        endTime: '2026-03-08T10:02:00Z',
        targetCarbs: 40,
        requiredCarbs: 40
      }
    }
    const wrapper = await mountSuspended(NextFueling, { shallow: true, props: { feed } })
    expect(wrapper.emitted('stale')).toBeUndefined()

    await vi.advanceTimersByTimeAsync(5 * 60_000)

    expect(wrapper.emitted('stale')).toHaveLength(1)
    wrapper.unmount()
  })
})
