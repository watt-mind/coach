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

  it('refreshes both polls immediately on return, replaces imminent ticks and detaches on unmount', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const add = vi.spyOn(document, 'addEventListener')
    const remove = vi.spyOn(document, 'removeEventListener')
    const wrapper = mount(ChatPlannedWorkoutCard, { props: pollingProps, global: { stubs } })
    await vi.advanceTimersByTimeAsync(0)
    fetchMock.mockClear()
    hidden.mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(11_999)
    expect(fetchMock).not.toHaveBeenCalled()
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock.mock.calls.map(([url]) => url).sort()).toEqual([
      '/api/runs/run-1',
      '/api/workouts/planned/workout-1'
    ])
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(3999)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    wrapper.unmount()
    const handlers = add.mock.calls.filter(([name]) => name === 'visibilitychange')
    expect(handlers.length).toBeGreaterThan(0)
    for (const [name, handler] of handlers) expect(remove).toHaveBeenCalledWith(name, handler)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(4000)
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  const structured = (title: string, durationSeconds = 600) => ({
    workout: {
      id: 'workout-1',
      title,
      syncStatus: 'SYNCED',
      structuredWorkout: { steps: [{ type: 'Active', durationSeconds }] }
    }
  })

  it('reads the regenerated steps after completion even if visibility just refreshed the old steps', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const live = trackIntervals()
    const run = Promise.withResolvers<any>()
    fetchMock
      .mockResolvedValueOnce({ status: 'EXECUTING' })
      .mockResolvedValueOnce(structured('Original'))
    const wrapper = mount(ChatPlannedWorkoutCard, { props: pollingProps, global: { stubs } })
    await vi.advanceTimersByTimeAsync(0)
    fetchMock
      .mockClear()
      .mockReturnValueOnce(run.promise)
      .mockResolvedValueOnce(structured('Original'))
      .mockResolvedValue(structured('Regenerated', 900))
    await vi.advanceTimersByTimeAsync(3000)
    hidden.mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Original')
    run.resolve({ status: 'COMPLETED' })
    await vi.advanceTimersByTimeAsync(8000)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(wrapper.text()).toContain('Regenerated')
    expect(live.size).toBe(0)
    for (const [, options] of fetchMock.mock.calls) expect(options?.timeout).toBe(15_000)
    wrapper.unmount()
  })

  it('keeps refreshing after completion in a hidden tab and a failed first read', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const live = trackIntervals()
    const run = Promise.withResolvers<any>()
    fetchMock
      .mockResolvedValueOnce({ status: 'EXECUTING' })
      .mockResolvedValueOnce(structured('Original'))
      .mockReturnValueOnce(run.promise)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(structured('Regenerated', 900))
    const wrapper = mount(ChatPlannedWorkoutCard, { props: pollingProps, global: { stubs } })
    try {
      await vi.advanceTimersByTimeAsync(3000)
      hidden.mockReturnValue(true)
      document.dispatchEvent(new Event('visibilitychange'))
      run.resolve({ status: 'COMPLETED' })
      await vi.advanceTimersByTimeAsync(150_000)
      expect(fetchMock).toHaveBeenCalledTimes(3)
      expect(live.size).toBe(1)
      hidden.mockReturnValue(false)
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(0)
      expect(fetchMock).toHaveBeenCalledTimes(4)
      expect(live.size).toBe(1)
      await vi.advanceTimersByTimeAsync(8000)
      expect(fetchMock).toHaveBeenCalledTimes(5)
      expect(wrapper.text()).toContain('Regenerated')
      expect(live.size).toBe(0)
    } finally {
      wrapper.unmount()
    }
  })

  it('shares in-flight refreshes when a run finishes as the tab returns', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const wrapper = mount(ChatPlannedWorkoutCard, { props: pollingProps, global: { stubs } })
    await vi.advanceTimersByTimeAsync(0)
    const run = Promise.withResolvers<any>()
    const workout = Promise.withResolvers<any>()
    fetchMock
      .mockClear()
      .mockImplementation((url: string) =>
        url.startsWith('/api/runs/') ? run.promise : workout.promise
      )
    await vi.advanceTimersByTimeAsync(4000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    hidden.mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(4000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    run.resolve({ status: 'COMPLETED' })
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    fetchMock.mockResolvedValue(structured('Regenerated', 900))
    workout.resolve({
      workout: {
        id: 'workout-1',
        structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 600 }] }
      }
    })
    await vi.advanceTimersByTimeAsync(8000)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(wrapper.text()).toContain('Regenerated')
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

  it.each([
    [404, 1],
    [503, 30]
  ])('bounds catch-up reads after a workout returns %i', async (status, attempts) => {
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
    try {
      await vi.advanceTimersByTimeAsync(0)
      hidden.mockReturnValue(true)
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(132_000)
      fetchMock
        .mockClear()
        .mockRejectedValue(Object.assign(new Error('Cannot load workout'), { status }))
      hidden.mockReturnValue(false)
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(150_000)
      expect(fetchMock).toHaveBeenCalledTimes(attempts)
      expect(live.size).toBe(0)
      expect(wrapper.text()).toContain('Cannot load workout')
    } finally {
      wrapper.unmount()
    }
  })

  it('does not start either timer for a deleted workout', async () => {
    const live = trackIntervals()
    fetchMock
      .mockResolvedValueOnce({ status: 'EXECUTING' })
      .mockRejectedValue(Object.assign(new Error('Deleted'), { statusCode: 404 }))
    const wrapper = mount(ChatPlannedWorkoutCard, { props: pollingProps, global: { stubs } })
    try {
      await vi.advanceTimersByTimeAsync(20_000)
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(live.size).toBe(0)
    } finally {
      wrapper.unmount()
    }
  })

  it('gives a completed run a fresh attempt after repeated workout failures', async () => {
    const live = trackIntervals()
    let completed = false
    let reads = 0
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/runs/')) return { status: completed ? 'COMPLETED' : 'EXECUTING' }
      reads++
      if (!completed) throw new Error('offline')
      return structured('Regenerated', 900)
    })
    const wrapper = mount(ChatPlannedWorkoutCard, { props: pollingProps, global: { stubs } })
    try {
      await vi.advanceTimersByTimeAsync(150_000)
      expect(reads).toBe(30)
      completed = true
      await vi.advanceTimersByTimeAsync(8000)
      expect(reads).toBe(31)
      expect(wrapper.text()).toContain('Regenerated')
      expect(live.size).toBe(0)
    } finally {
      wrapper.unmount()
    }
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

  it.each([1, 2])(
    'keeps checking a run after a network failure on read %i and a long hidden period',
    async (failureAt) => {
      const live = trackIntervals()
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
      let runCalls = 0
      let completed = false
      fetchMock.mockImplementation(async (url: string) => {
        if (!url.startsWith('/api/runs/')) return structured(completed ? 'Regenerated' : 'Original')
        runCalls++
        if (runCalls === failureAt) throw new TypeError('Failed to fetch')
        if (runCalls === failureAt + 1) throw new DOMException('Timed out', 'TimeoutError')
        return { status: completed ? 'COMPLETED' : 'EXECUTING' }
      })
      const wrapper = mount(ChatPlannedWorkoutCard, { props: pollingProps, global: { stubs } })
      try {
        await vi.advanceTimersByTimeAsync((failureAt - 1) * 3000)
        expect(live.size).toBe(2)
        hidden.mockReturnValue(true)
        document.dispatchEvent(new Event('visibilitychange'))
        await vi.advanceTimersByTimeAsync(150_000)
        expect(runCalls).toBe(failureAt)
        hidden.mockReturnValue(false)
        document.dispatchEvent(new Event('visibilitychange'))
        await vi.advanceTimersByTimeAsync(130_000)
        expect(runCalls).toBeGreaterThan(failureAt + 1)
        expect(live.size).toBe(2)
        completed = true
        await vi.advanceTimersByTimeAsync(8000)
        expect(wrapper.text()).toContain('Regenerated')
        expect(live.size).toBe(0)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each([
    [401, 1],
    [500, 40]
  ])('stops asking for a run that keeps answering %i', async (status, attempts) => {
    const live = trackIntervals()
    let runCalls = 0
    fetchMock.mockImplementation(async (url: string) => {
      if (!url.startsWith('/api/runs/')) return structured('Original')
      runCalls++
      throw Object.assign(new Error('Cannot read run'), { status })
    })
    const wrapper = mount(ChatPlannedWorkoutCard, { props: pollingProps, global: { stubs } })
    try {
      await vi.advanceTimersByTimeAsync(300_000)
      expect(runCalls).toBe(attempts)
      expect(live.size).toBe(0)
      expect(wrapper.text()).toContain('Cannot read run')
    } finally {
      wrapper.unmount()
    }
  })

  it('recovers from a short outage while waiting for steps without a run', async () => {
    const live = trackIntervals()
    let reads = 0
    fetchMock.mockImplementation(async () => {
      reads++
      if (reads < 5) throw new Error('offline')
      return structured('Generated')
    })
    const wrapper = mount(ChatPlannedWorkoutCard, {
      props: {
        toolName: 'create_planned_workout',
        response: { workout_id: 'workout-1', structure_generation: 'pending' },
        args: { generate_structure: true }
      },
      global: { stubs }
    })
    try {
      await vi.advanceTimersByTimeAsync(20_000)
      expect(wrapper.text()).toContain('Generated')
      expect(live.size).toBe(0)
    } finally {
      wrapper.unmount()
    }
  })

  it('follows missing steps for two more minutes when the run is gone', async () => {
    const live = trackIntervals()
    let runCalls = 0
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/runs/')) {
        runCalls++
        if (runCalls === 1) return { status: 'EXECUTING' }
        throw Object.assign(new Error('run expired'), { statusCode: 404 })
      }
      return { workout: { id: 'workout-1', syncStatus: 'SYNCED' } }
    })

    const wrapper = mount(ChatPlannedWorkoutCard, { props: pollingProps, global: { stubs } })
    await vi.advanceTimersByTimeAsync(0)
    expect(live.size).toBe(2)
    await vi.advanceTimersByTimeAsync(3000)
    expect(live.size).toBe(1)
    await vi.advanceTimersByTimeAsync(119_000)
    expect(live.size).toBe(1)
    await vi.advanceTimersByTimeAsync(11_000)
    expect(runCalls).toBe(2)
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
