// @vitest-environment happy-dom
import { mount, renderToString } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ChatPlannedWorkoutCard from '../../../app/components/chat/ChatPlannedWorkoutCard.vue'

vi.mock('@tolgee/vue', () => import('../mocks/tolgee-en'))

vi.mock('../../../app/composables/useFormat', () => ({
  useFormat: () => ({
    formatDateUTC: (date: string | Date) => String(date)
  })
}))

const fetchMock = vi.fn()

describe('ChatPlannedWorkoutCard', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('$fetch', fetchMock)
    fetchMock.mockResolvedValue({
      workout: {
        id: 'workout-1',
        syncStatus: 'SUCCESS',
        structure: null
      }
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    fetchMock.mockReset()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('tracks pollStartedAt without throwing during structure-wait timeout', async () => {
    const wrapper = mount(ChatPlannedWorkoutCard, {
      props: {
        toolName: 'create_planned_workout',
        response: {
          workout_id: 'workout-1',
          structure_generation: 'pending'
        },
        args: {
          generate_structure: true
        }
      },
      global: {
        stubs: {
          MiniWorkoutChart: true,
          WorkoutMessagesTimeline: true,
          UBadge: { template: '<span><slot /></span>' },
          UButton: { template: '<button><slot /></button>' },
          UIcon: { template: '<i />' },
          UAlert: { template: '<div><slot /></div>' }
        }
      }
    })

    await vi.runOnlyPendingTimersAsync()
    await vi.advanceTimersByTimeAsync(130_000)

    expect(wrapper.exists()).toBe(true)
  })

  // A run id and no structure yet: nothing ever stops this polling by itself
  const pollingProps = {
    toolName: 'generate_planned_workout_structure',
    response: { workout_id: 'workout-1', run_id: 'run-1' },
    args: {}
  }
  const stubs = { UBadge: true, UButton: true, UIcon: true, UAlert: true }

  /** The intervals that have been started and not cleared. */
  function trackIntervals() {
    const live = new Set<unknown>()
    const set = globalThis.setInterval
    const clear = globalThis.clearInterval
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((...args: Parameters<typeof set>) => {
      const id = set(...args)
      live.add(id)
      return id
    }) as typeof set)
    vi.spyOn(globalThis, 'clearInterval').mockImplementation(((id: Parameters<typeof clear>[0]) => {
      live.delete(id)
      clear(id)
    }) as typeof clear)
    return live
  }

  it('starts no polling timer during server rendering (CW-1245)', async () => {
    const live = trackIntervals()

    await renderToString(ChatPlannedWorkoutCard, { props: pollingProps, global: { stubs } })
    await vi.advanceTimersByTimeAsync(0)

    expect(live.size).toBe(0)
  })

  it('leaves no timer behind when polling restarts before the first request ends (CW-1245)', async () => {
    const live = trackIntervals()
    const wrapper = mount(ChatPlannedWorkoutCard, { props: pollingProps, global: { stubs } })

    // Restarts polling while the first request is still pending
    await wrapper.setProps({ response: { ...pollingProps.response, status: 'ok' } })
    await vi.advanceTimersByTimeAsync(0)

    // One timer for the workout and one for the run
    expect(live.size).toBe(2)

    wrapper.unmount()
    expect(live.size).toBe(0)
  })

  it('starts no polling timers when workout and run are already complete', async () => {
    const live = trackIntervals()
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/runs/')) {
        return { status: 'COMPLETED' }
      }
      return {
        workout: {
          id: 'workout-1',
          syncStatus: 'SYNCED',
          structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 600 }] }
        }
      }
    })

    const wrapper = mount(ChatPlannedWorkoutCard, { props: pollingProps, global: { stubs } })
    await vi.advanceTimersByTimeAsync(0)

    expect(live.size).toBe(0)
    wrapper.unmount()
  })

  it('follows the workout for two more minutes when the run status cannot be read', async () => {
    const live = trackIntervals()
    let runCalls = 0
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/runs/')) {
        runCalls++
        if (runCalls === 1) return { status: 'EXECUTING' }
        throw new Error('run expired')
      }
      return {
        workout: {
          id: 'workout-1',
          syncStatus: 'SYNCED',
          structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 600 }] }
        }
      }
    })

    const wrapper = mount(ChatPlannedWorkoutCard, { props: pollingProps, global: { stubs } })
    await vi.advanceTimersByTimeAsync(0)
    expect(live.size).toBe(2)

    await vi.advanceTimersByTimeAsync(3000)
    expect(live.size).toBe(1)
    await vi.advanceTimersByTimeAsync(130_000)
    expect(live.size).toBe(0)
    wrapper.unmount()
  })
})
