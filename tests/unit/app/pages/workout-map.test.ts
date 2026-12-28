// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { encode } from '@googlemaps/polyline-codec'
import { computed, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MapPage from '../../../../app/pages/workouts/[id]/map.vue'

const answers = vi.hoisted(() => ({ workout: {} as any, streams: {} as any }))

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => {
    const translate = (key: string) => key
    return { t: computed(() => translate) }
  },
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
}))

mockNuxtImport('useFetch', () => (url: any) => {
  const answer = String(url.value ?? url).endsWith('/streams') ? answers.streams : answers.workout
  return Promise.resolve({ data: ref(answer.data ?? null), error: ref(answer.error ?? null) })
})

const route: [number, number][] = [
  [47.5, 19.05],
  [47.51, 19.06]
]

async function mount(workout: any, streams: any) {
  answers.workout = workout
  answers.streams = streams
  const wrapper = await mountSuspended(MapPage, { shallow: true, route: '/workouts/w1/map' })
  await flushPromises()
  return wrapper.vm as any
}

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('workout map page', () => {
  it('shows the route of an activity that only has a summary line', async () => {
    const page = await mount(
      { data: { id: 'w1', title: 'Ride', summaryPolyline: encode(route) } },
      { error: { statusCode: 404, message: 'Not Found' } }
    )

    expect(page.error).toBeNull()
    expect(page.loading).toBe(false)
    expect(page.hasRecordedRoute).toBe(false)
    expect(page.summaryPolylineCoordinates).toEqual(route)
  })

  it.each([
    [{ id: 'w1', title: 'Yoga' }, 404],
    [{ id: 'w1', title: 'Ride', summaryPolyline: encode(route) }, 500]
  ])('reports missing streams otherwise', async (data, statusCode) => {
    const page = await mount({ data }, { error: { statusCode, message: '[GET] "/x": failed' } })

    expect(page.error).toBe('map_load_failed')
    expect(page.loading).toBe(false)
  })

  const recording = {
    time: [0, 1, 2, 602, 603],
    heartrate: [120, 120, 120, 150, 150],
    latlng: [1, 2, 3, 4, 5].map((n) => [n, n]),
    hrZones: [
      { name: 'Z1', min: 0, max: 130 },
      { name: 'Z2', min: 131, max: 200 }
    ],
    hrZoneTimes: [3, 2]
  }

  it('shows the zone times without the recording pauses', async () => {
    const page = await mount({ data: { id: 'w1', title: 'Ride' } }, { data: recording })

    expect(page.hrZones.map((zone: any) => zone.time)).toEqual([3, 2])
  })

  it('shows the segment chosen last, however late an earlier one answers', async () => {
    const page = await mount({ data: { id: 'w1', title: 'Ride' } }, { data: recording })
    const pending: ((value: unknown) => void)[] = []
    vi.stubGlobal(
      '$fetch',
      vi.fn(() => new Promise((resolve) => pending.push(resolve)))
    )

    page.onChartSelect([0, 1])
    page.onChartSelect([1, 2])
    pending[1]!({ startTime: 1 })
    await flushPromises()
    pending[0]!({ startTime: 0 })
    await flushPromises()
    expect(page.selectedSegmentSummary).toEqual({ startTime: 1 })
    expect(page.selectedSegmentLoading).toBe(false)

    page.onChartSelect([0, 2])
    expect(page.selectedSegmentSummary).toBeNull()
    page.clearSelectedSegment()
    pending[2]!({ startTime: 0 })
    await flushPromises()
    expect(page.selectedSegmentSummary).toBeNull()
  })
})

it('uses Fahrenheit on the map temperature scale and readings', async () => {
  const page = await mount(
    { data: { id: 'w1', title: 'Ride' } },
    { data: { time: [0, 1], latlng: route, temp: [0, 20] } }
  )
  page.userStore.profile = { temperatureUnits: 'Fahrenheit' }
  await flushPromises()
  expect(page.displayStreams.temp).toEqual([32, 68])
  expect(page.getStreamMetadata('temp').unit).toBe('°F')
})
