// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import Intervals from '~/pages/workouts/[id]/intervals.vue'

vi.mock('@tolgee/vue', () => ({ useTranslate: () => ({ t: { value: (key: string) => key } }) }))
afterEach(() => vi.unstubAllGlobals())

it('converts the interval chart velocity stream to mph and keeps gaps', async () => {
  const store = useUserStore()
  store.profile = { distanceUnits: 'Miles' } as any
  const chartData = { time: [0, 1], pace: [10, null] }
  vi.stubGlobal(
    '$fetch',
    vi.fn().mockResolvedValue({ workoutType: 'Ride', intervals: [], chartData })
  )
  try {
    const wrapper = await mountSuspended(Intervals, { shallow: true })
    await flushPromises()
    const dataset = (wrapper.vm as any).chartDatasets[0]
    expect(dataset.unit).toBe('mph')
    expect(dataset.data[0]).toBeCloseTo(22.37, 2)
    expect(dataset.data[1]).toBeNull()
    expect(chartData.pace[0]).toBe(10)
    wrapper.unmount()
  } finally {
    store.profile = null
  }
})
