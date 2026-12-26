// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed, defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useSetupProgress } from '../../../../app/composables/useSetupProgress'

const mocks = vi.hoisted(() => ({
  setup: null as any,
  coaching: { isCoachingMode: false }
}))
mockNuxtImport('useOnboardingStatus', () => () => mocks.setup)
mockNuxtImport('useCoachingStore', () => () => mocks.coaching)

describe('useSetupProgress', () => {
  const status = ref<any>(null)
  const refresh = vi.fn(async () => {})
  const startFirstInsight = vi.fn(async () => {})
  const onImported = vi.fn()
  const Page = defineComponent({
    setup() {
      useSetupProgress({ onImported })
      return () => h('div')
    }
  })

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.clearAllMocks()
    mocks.coaching.isCoachingMode = false
    mocks.setup = {
      status,
      activationComplete: computed(() => Boolean(status.value?.activationComplete)),
      refresh,
      startFirstInsight
    }
  })
  afterEach(() => vi.useRealTimers())

  it('follows an import until it ends, then loads the page and starts the first insight', async () => {
    status.value = { isImporting: true, insightState: 'waiting' }
    const wrapper = await mountSuspended(Page)

    await vi.advanceTimersByTimeAsync(5000)
    expect(refresh).toHaveBeenCalledTimes(1)

    status.value = { isImporting: false, insightState: 'available' }
    await flushPromises()
    expect(onImported).toHaveBeenCalledOnce()
    expect(startFirstInsight).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(120_000)
    expect(refresh.mock.calls.length).toBeLessThanOrEqual(2)
    wrapper.unmount()
  })

  it('stops asking when the page is left', async () => {
    status.value = { isImporting: false, insightState: 'running' }
    const wrapper = await mountSuspended(Page)
    wrapper.unmount()

    await vi.advanceTimersByTimeAsync(60_000)
    expect(refresh).not.toHaveBeenCalled()
  })

  it('starts nothing for a coach who looks at an athlete', async () => {
    mocks.coaching.isCoachingMode = true
    status.value = { isImporting: false, insightState: 'available' }
    const wrapper = await mountSuspended(Page)

    expect(startFirstInsight).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
