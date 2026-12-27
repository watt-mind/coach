// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { effectScope } from 'vue'
import { expect, it, vi } from 'vitest'
import { useActivityRealtime } from '../../../../app/composables/useActivityRealtime'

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

  scope.stop()
  vi.useRealTimers()
})
