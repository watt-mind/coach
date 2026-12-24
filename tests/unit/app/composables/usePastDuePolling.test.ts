// @vitest-environment happy-dom
import { renderToString } from '@vue/server-renderer'
import { mount } from '@vue/test-utils'
import { createSSRApp, defineComponent, h, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { usePastDuePolling } from '../../../../app/composables/usePastDuePolling'

describe('usePastDuePolling (CW-1245)', () => {
  const status = ref('PAST_DUE')
  const sync = vi.fn(async () => {})
  const Page = defineComponent({
    setup() {
      usePastDuePolling(() => status.value, sync)
      return () => h('div')
    }
  })

  beforeEach(() => {
    vi.useFakeTimers()
    sync.mockClear()
    status.value = 'PAST_DUE'
  })

  afterEach(() => vi.useRealTimers())

  it('starts no timer during server rendering', async () => {
    const started = vi.spyOn(globalThis, 'setInterval')

    await renderToString(createSSRApp(Page))

    expect(started).not.toHaveBeenCalled()
  })

  it('polls from mount when the status is already PAST_DUE, until unmounted', async () => {
    const wrapper = mount(Page)

    await vi.advanceTimersByTimeAsync(10_000)
    expect(sync).toHaveBeenCalledTimes(2)

    wrapper.unmount()
    expect(vi.getTimerCount()).toBe(0)

    status.value = 'ACTIVE'
    await nextTick()
    status.value = 'PAST_DUE'
    await nextTick()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('follows status changes', async () => {
    status.value = 'ACTIVE'
    const wrapper = mount(Page)
    expect(vi.getTimerCount()).toBe(0)

    status.value = 'PAST_DUE'
    await nextTick()
    expect(vi.getTimerCount()).toBe(1)

    status.value = 'ACTIVE'
    await nextTick()
    expect(vi.getTimerCount()).toBe(0)
    wrapper.unmount()
  })
})
