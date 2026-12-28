// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { effectScope, nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
import {
  RECONNECT_SPREAD_MS,
  useActivityRealtime
} from '../../../../app/composables/useActivityRealtime'

const listeners = vi.hoisted(() => ({ event: null as any, reconnect: null as any }))
vi.mock('../../../../app/composables/useUserRuns', () => ({
  useRealtimeEvents: () => ({
    onEvent: (callback: any) => (listeners.event = callback),
    onReconnect: (callback: any) => (listeners.reconnect = callback)
  })
}))
mockNuxtImport('useRuntimeConfig', (original) => () => {
  const config = original()
  return { ...config, public: { ...config.public, realtimeBusEnabled: true } }
})

it('refreshes once for relevant events and a returned connection', async () => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  const refresh = vi.fn()
  const scope = effectScope()
  scope.run(() => useActivityRealtime(refresh, (event) => event.entityId === 'shown'))
  const receive = (entityId: string) =>
    listeners.event({ channel: 'activity', event: { scope: 'calendar', entityId } })

  receive('other')
  await vi.advanceTimersByTimeAsync(500)
  expect(refresh).not.toHaveBeenCalled()

  receive('shown')
  listeners.reconnect()
  await vi.advanceTimersByTimeAsync(500)
  expect(refresh).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(RECONNECT_SPREAD_MS)
  expect(refresh).toHaveBeenCalledOnce()

  scope.stop()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('spreads the reload after a returned connection, and waits for a hidden tab', async () => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  let state: DocumentVisibilityState = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => state)
  const show = async (next: DocumentVisibilityState) => {
    state = next
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
  }
  const refresh = vi.fn()
  const scope = effectScope()
  scope.run(() => useActivityRealtime(refresh))

  listeners.reconnect()
  await vi.advanceTimersByTimeAsync(RECONNECT_SPREAD_MS / 2 - 100)
  expect(refresh).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(600)
  expect(refresh).toHaveBeenCalledOnce()

  refresh.mockClear()
  await show('hidden')
  listeners.reconnect()
  listeners.reconnect()
  await vi.advanceTimersByTimeAsync(RECONNECT_SPREAD_MS * 2)
  expect(refresh).not.toHaveBeenCalled()
  await show('visible')
  await vi.advanceTimersByTimeAsync(500)
  expect(refresh).toHaveBeenCalledOnce()

  scope.stop()
  vi.restoreAllMocks()
  vi.useRealTimers()
})
