// @vitest-environment nuxt
import { mount } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { MIDNIGHT_SPREAD_MS, useZonedDay } from '../../../../app/composables/useZonedDay'

it('tracks local midnight across DST, timezone changes and a sleeping tab', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-03-08T04:59:59Z'))
  vi.spyOn(Math, 'random').mockReturnValue(0)
  const zone = ref('America/New_York')
  const wrapper = mount({
    setup() {
      const day = useZonedDay(zone)
      return () => day.value.toISOString().slice(0, 10)
    }
  })
  try {
    expect(wrapper.text()).toBe('2026-03-07')
    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.text()).toBe('2026-03-08')
    await vi.advanceTimersByTimeAsync(23 * 3600000)
    expect(wrapper.text()).toBe('2026-03-09')
    zone.value = 'Pacific/Honolulu'
    await nextTick()
    expect(wrapper.text()).toBe('2026-03-08')
    vi.setSystemTime(new Date('2026-03-11T12:00:00Z'))
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
    expect(wrapper.text()).toBe('2026-03-11')
  } finally {
    wrapper.unmount()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})

it('falls back to UTC for an unknown zone on the server and while mounted', async () => {
  const { renderToString } = await import('vue/server-renderer')
  const { createSSRApp } = await import('vue')
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0)
  vi.setSystemTime(new Date('2026-03-08T23:59:59Z'))
  const zone = ref('Unknown/Zone')
  const component = {
    setup() {
      const day = useZonedDay(zone)
      return () => day.value.toISOString().slice(0, 10)
    }
  }
  try {
    expect(await renderToString(createSSRApp(component))).toBe('2026-03-08')
    const wrapper = mount(component)
    try {
      await vi.advanceTimersByTimeAsync(1000)
      expect(wrapper.text()).toBe('2026-03-09')
      zone.value = 'America/New_York'
      await nextTick()
      expect(wrapper.text()).toBe('2026-03-08')
      zone.value = 'Invalid'
      await nextTick()
      expect(wrapper.text()).toBe('2026-03-09')
    } finally {
      wrapper.unmount()
    }
  } finally {
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})

it('spreads the new day over the open tabs and leaves hidden ones until they are shown', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-03-08T23:59:59Z'))
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const component = {
    setup() {
      const day = useZonedDay(ref('UTC'))
      return () => day.value.toISOString().slice(0, 10)
    }
  }
  const wrapper = mount(component)
  try {
    await vi.advanceTimersByTimeAsync(1000 + MIDNIGHT_SPREAD_MS / 2 - 1)
    expect(wrapper.text()).toBe('2026-03-08')
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.text()).toBe('2026-03-09')

    visibility.mockReturnValue('hidden')
    await vi.advanceTimersByTimeAsync(24 * 3600000)
    expect(wrapper.text()).toBe('2026-03-09')
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
    expect(wrapper.text()).toBe('2026-03-10')
  } finally {
    wrapper.unmount()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})
