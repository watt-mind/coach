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

  it('pauses both refreshes in a hidden tab and catches up on return', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const wrapper = mount(ChatPlannedWorkoutCard, { props: pollingProps, global: { stubs } })
    await vi.advanceTimersByTimeAsync(0)
    fetchMock.mockClear()
    hidden.mockReturnValue(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect.soft(fetchMock).not.toHaveBeenCalled()
    fetchMock.mockClear()
    hidden.mockReturnValue(false)
    await vi.advanceTimersByTimeAsync(4000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('retries a failed catch-up before timing out a structure delivered while hidden', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const live = trackIntervals()
    const wrapper = mount(ChatPlannedWorkoutCard, {
      props: {
        toolName: 'create_planned_workout',
        response: { workout_id: 'workout-1', structure_generation: 'pending' },
        args: { generate_structure: true }
      },
      global: { stubs }
    })
    await vi.advanceTimersByTimeAsync(0)
    hidden.mockReturnValue(true)
    await vi.advanceTimersByTimeAsync(132_000)
    fetchMock
      .mockClear()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        workout: {
          id: 'workout-1',
          title: 'Ready ride',
          syncStatus: 'SYNCED',
          structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 600 }] }
        }
      })
    hidden.mockReturnValue(false)
    await vi.advanceTimersByTimeAsync(8000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Ready ride')
    expect(live.size).toBe(0)
    wrapper.unmount()
  })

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

  it('does not wait for steps after a rename (CW-1437)', async () => {
    const live = trackIntervals()
    const wrapper = mount(ChatPlannedWorkoutCard, {
      props: {
        toolName: 'update_planned_workout',
        response: { success: true, workout_id: 'workout-1' },
        args: { workout_id: 'workout-1', title: 'Easy ride' }
      },
      global: { stubs }
    })
    await vi.advanceTimersByTimeAsync(0)

    expect(live.size).toBe(0)
    expect(wrapper.text()).not.toContain('Waiting')
    wrapper.unmount()
  })

  it.each(['queued', 'pending'])(
    'waits for steps that an update asked for: %s (CW-1437)',
    async (structure_generation) => {
      const live = trackIntervals()
      const wrapper = mount(ChatPlannedWorkoutCard, {
        props: {
          toolName: 'update_planned_workout',
          response: { success: true, workout_id: 'workout-1', structure_generation }
        },
        global: { stubs }
      })
      await vi.advanceTimersByTimeAsync(0)

      expect(live.size).toBe(1)
      wrapper.unmount()
    }
  )

  it('stops and says so when the run that makes the steps fails (CW-1437)', async () => {
    const live = trackIntervals()
    let status = 'EXECUTING'
    fetchMock.mockImplementation(async (url: string) =>
      url.startsWith('/api/runs/') ? { status } : { workout: { id: 'workout-1' } }
    )
    const wrapper = mount(ChatPlannedWorkoutCard, { props: pollingProps, global: { stubs } })
    await vi.advanceTimersByTimeAsync(0)
    expect(live.size).toBe(2)

    status = 'FAILED'
    await vi.advanceTimersByTimeAsync(3000)

    expect(live.size).toBe(0)
    expect(wrapper.text()).toContain('failed')
    expect(wrapper.text()).not.toContain('Waiting')
    wrapper.unmount()
  })

  it('gives up two minutes after a run that ended without steps (CW-1437)', async () => {
    const live = trackIntervals()
    fetchMock.mockImplementation(async (url: string) =>
      url.startsWith('/api/runs/') ? { status: 'COMPLETED' } : { workout: { id: 'workout-1' } }
    )
    const wrapper = mount(ChatPlannedWorkoutCard, { props: pollingProps, global: { stubs } })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(live.size).toBe(1)

    await vi.advanceTimersByTimeAsync(70_000)
    expect(live.size).toBe(0)
    wrapper.unmount()
  })
})
