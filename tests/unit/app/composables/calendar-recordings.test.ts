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
