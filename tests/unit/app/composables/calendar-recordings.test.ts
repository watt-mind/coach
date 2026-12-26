import { ref, nextTick, effectScope } from 'vue'
import { it, expect, vi } from 'vitest'
import { useCalendarRecordings } from '../../../../app/composables/useCalendarRecordings'
it('fetches on open, shares requests and isolates late results by selection and month', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('$fetch', fetch)
  const scope = effectScope()
  try {
    const requests = Array.from({ length: 3 }, () => Promise.withResolvers<any[]>())
    requests.forEach((r) => fetch.mockReturnValueOnce(r.promise))
    const month = ref('Jan'),
      visible = ref<string[]>([])
    const { streamsMap, streamsLoading } = scope.run(() => useCalendarRecordings(month, visible))!
    expect(fetch).not.toHaveBeenCalled()
    visible.value = ['a']
    await nextTick()
    visible.value = ['a', 'b']
    await nextTick()
    expect(fetch.mock.calls.map((c) => c[1].body.workoutIds)).toEqual([['a'], ['b']])
    visible.value = ['b']
    await nextTick()
    requests[0]!.resolve([{ workoutId: 'a' }])
    await nextTick()
    expect(streamsMap.value).toEqual({})
    expect(streamsLoading.value).toBe(true)
    visible.value = ['a']
    await nextTick()
    expect(streamsMap.value.a).toBeDefined()
    expect(fetch).toHaveBeenCalledTimes(2)
    month.value = 'Feb'
    visible.value = ['b']
    await nextTick()
    requests[1]!.resolve([{ workoutId: 'b' }])
    await nextTick()
    expect(streamsMap.value).toEqual({})
    requests[2]!.resolve([{ workoutId: 'b' }])
    await nextTick()
    expect(streamsMap.value.b).toBeDefined()
    expect(streamsLoading.value).toBe(false)
  } finally {
    scope.stop()
    vi.unstubAllGlobals()
  }
})

it('revalidates the open selection after refresh without blanking rows or accepting stale responses', async () => {
  const scope = effectScope()
  const older = Promise.withResolvers<any[]>()
  const latest = Promise.withResolvers<any[]>()
  const fetch = vi
    .fn()
    .mockResolvedValueOnce([{ workoutId: 'a', hr: [100] }, { workoutId: 'b' }])
    .mockReturnValueOnce(older.promise)
    .mockReturnValueOnce(latest.promise)
  vi.stubGlobal('$fetch', fetch)
  try {
    const calendar = ref({}),
      visible = ref(['a', 'b'])
    const { streamsMap, streamsLoading } = scope.run(() =>
      useCalendarRecordings(ref('Jan'), visible, calendar)
    )!
    await nextTick()
    visible.value = ['a']
    calendar.value = {}
    await nextTick()
    expect(fetch.mock.calls[1]![1].body.workoutIds).toEqual(['a'])
    expect(streamsMap.value).toEqual({ a: { workoutId: 'a', hr: [100] } })
    expect(streamsLoading.value).toBe(false)
    calendar.value = {}
    visible.value = ['a', 'c']
    await nextTick()
    expect(fetch.mock.calls[2]![1].body.workoutIds).toEqual(['a', 'c'])
    expect(streamsLoading.value).toBe(true)
    latest.resolve([{ workoutId: 'a', hr: [120] }, { workoutId: 'c' }])
    await nextTick()
    older.resolve([{ workoutId: 'a', hr: [110] }])
    await nextTick()
    expect(streamsMap.value).toEqual({ a: { workoutId: 'a', hr: [120] }, c: { workoutId: 'c' } })
  } finally {
    scope.stop()
    vi.unstubAllGlobals()
  }
})

it('retries failed and omitted recordings without refetching successful rows', async () => {
  const scope = effectScope()
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([{ workoutId: 'a' }])
    .mockResolvedValueOnce([{ workoutId: 'b' }])
  vi.stubGlobal('$fetch', fetch)
  try {
    const { streamsError, retryStreams, streamsMap } = scope.run(() =>
      useCalendarRecordings(ref('Jan'), ref(['a', 'b']))
    )!
    await nextTick()
    expect(streamsError.value).toBe(true)
    await retryStreams()
    expect(streamsError.value).toBe(true)
    await retryStreams()
    expect(fetch.mock.calls[2]![1].body.workoutIds).toEqual(['b'])
    expect(streamsError.value).toBe(false)
    expect(Object.keys(streamsMap.value)).toEqual(['a', 'b'])
  } finally {
    scope.stop()
    vi.unstubAllGlobals()
  }
})
