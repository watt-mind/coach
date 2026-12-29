// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MetricDetailModal from '../../../../../app/components/workouts/MetricDetailModal.vue'

const profile = vi.hoisted(() => ({ distanceUnits: 'Kilometers', temperatureUnits: 'Celsius' }))
mockNuxtImport('useUserStore', () => () => ({ profile }))

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

const historyOf = (...values: number[]) => ({
  activityType: 'Run',
  currentDate: '2026-03-10T00:00:00Z',
  points: values.map((value, i) => ({
    workoutId: `w-${i}`,
    date: '2026-03-08T00:00:00Z',
    title: 'Before',
    value
  })),
  periodPoints: values.map((value) => ({ date: '2026-03-08T00:00:00Z', value }))
})

const mount = async (props: Record<string, unknown>) => {
  const wrapper = await mountSuspended(MetricDetailModal, {
    props: { modelValue: true, workoutId: 'w', value: '', metricKey: '', ...props },
    global: { stubs: { UModal: { template: '<div><slot name="body" /></div>' }, ClientOnly: true } }
  })
  await flushPromises()
  return wrapper
}

describe('MetricDetailModal (CW-1344)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    Object.assign(profile, { distanceUnits: 'Kilometers', temperatureUnits: 'Celsius' })
  })

  it('shows only the history of the metric opened last', async () => {
    const answers: Record<string, (value: unknown) => void> = {}
    vi.stubGlobal('$fetch', (_url: string, { query }: any) => {
      return new Promise((resolve) => (answers[query.metricKey] = resolve))
    })
    const wrapper = await mount({ metricKey: 'Avg HR', value: '150 bpm' })
    const points = () => (wrapper.vm as any).history.points.map(({ value }: any) => value)

    await wrapper.setProps({ modelValue: false })
    await wrapper.setProps({ modelValue: true, metricKey: 'Avg Power', value: '230 W' })
    answers['Avg Power']!(historyOf(230))
    await flushPromises()
    answers['Avg HR']!(historyOf(145))
    await flushPromises()
    expect(points()).toEqual([230])

    // Nothing of the metric before while the next one loads
    await wrapper.setProps({ metricKey: 'Max HR', value: '180 bpm' })
    expect(points()).toEqual([])
  })

  it.each([
    ['RPE', '7/10', 7, 7, 0],
    ['Feel', '4/5', 4, 5, -20],
    ['Work > FTP', '12.0 kJ', 12000, 10000, 20],
    ["W'", '20.0 kJ', 20000, 20000, 0],
    ['Duration', '1h 0m 0s', 3600, 4000, -10],
    ['Elapsed Time', '1h', 3600, 4000, -10],
    ['Timer Time', '1h', 3600, 4000, -10]
  ])('compares %s as a number', async (metricKey, value, numericValue, before, delta) => {
    vi.stubGlobal('$fetch', async () => historyOf(before))
    const wrapper = await mount({ metricKey, value, numericValue })
    expect((wrapper.vm as any).delta7d).toBeCloseTo(delta)
  })

  it('compares Form in points, so that a rise from below zero is one', async () => {
    vi.stubGlobal('$fetch', async () => historyOf(-10))
    const wrapper = await mount({ metricKey: 'Form (TSB)', value: '-5', numericValue: -5 })
    expect((wrapper.vm as any).delta7d).toBe(5)
    expect(wrapper.text()).toContain('↑ 5')
    expect(wrapper.text()).not.toContain('%')
  })

  it('compares the speed of a ride in one unit', async () => {
    vi.stubGlobal('$fetch', async () => historyOf(10))
    const ride = { metricKey: 'Average Speed', value: '36.0', unit: 'km/h', activityType: 'Ride' }
    expect(((await mount({ ...ride, numericValue: 10 })).vm as any).delta7d).toBeCloseTo(0)
    expect(((await mount(ride)).vm as any).delta7d).toBeCloseTo(0)
  })

  it.each([
    ['Duration', 3725, '1h 2m 5s', '1h 2m 5s'],
    ['Distance', 16093.44, '16.09 km', '10.00 mi'],
    ['Elevation', 1000, '1,000 m', '3,281 ft'],
    ['Elapsed Time', 3725, '1h 2m 5s', '1h 2m 5s'],
    ['Total Ascent', 1000, '1,000 m', '3,281 ft'],
    ['Total Descent', 1000, '1,000 m', '3,281 ft'],
    ['Average Pace', 300, '5:00/km', '8:03/mi'],
    ['Avg Temp', 20, '20.0°C', '68.0°F'],
    ["W'", 20500, '20.5 kJ', '20.5 kJ']
  ])('shows the history of %s in the units of the athlete', async (metricKey, value, km, mi) => {
    vi.stubGlobal('$fetch', async () => historyOf(value))
    expect((await mount({ metricKey, numericValue: value })).text()).toContain(km)
    Object.assign(profile, { distanceUnits: 'Miles', temperatureUnits: 'Fahrenheit' })
    expect((await mount({ metricKey, numericValue: value })).text()).toContain(mi)
  })

  it.each([
    ['Avg Cadence', 110, 1, 110],
    ['Max Cadence', 110, 2, 220]
  ])('reads the %s of a Garmin run like its page', async (metricKey, stored, scale, shown) => {
    const history = historyOf(stored)
    vi.stubGlobal('$fetch', async () => ({
      ...history,
      points: history.points.map((point) => ({ ...point, cadenceScale: scale }))
    }))
    const wrapper = await mount({ metricKey, activityType: 'Run' })
    expect((wrapper.vm as any).history.points[0].value).toBe(shown)
  })

  it('averages the whole period, not only the listed activities', async () => {
    vi.stubGlobal('$fetch', async () => ({
      ...historyOf(100, 100),
      periodPoints: historyOf(100, 100, 100, 230).periodPoints
    }))
    const wrapper = await mount({ metricKey: 'Avg Power', value: '100 W' })
    expect((wrapper.vm as any).avg45d).toBeCloseTo(132.5)
    expect((wrapper.vm as any).max45d).toBe(230)
    expect((wrapper.vm as any).history.points).toHaveLength(2)
  })

  it('gives no percentage for a temperature', async () => {
    vi.stubGlobal('$fetch', async () => historyOf(10))
    const wrapper = await mount({ metricKey: 'Avg Temp', value: '20.0°C', numericValue: 20 })
    expect((wrapper.vm as any).delta7d).toBeNull()
  })
})
