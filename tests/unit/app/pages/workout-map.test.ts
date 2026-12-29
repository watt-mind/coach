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

  it('selects the lap, interval or climb that is tapped', async () => {
    const page = await mount(
      { data: { id: 'w1', title: 'Run', type: 'Run' } },
      {
        data: {
          ...recording,
          lapSplits: [
            { lap: 1, time: 2, distance: 5 },
            { lap: 2, time: 601, distance: 900 }
          ],
          // Longer recordings arrive thinned out, so the exact times lie between two samples
          detectedClimbs: [
            { start_index: 1, end_index: 3, start_time: 1.5, end_time: 580, ascent: 40 }
          ]
        }
      }
    )
    const summary = { startTime: 2, durationSec: 601, distanceMeters: 900, averageHr: 150.4 }
    const request = vi.fn((_url: string, _options: any) => Promise.resolve(summary))
    vi.stubGlobal('$fetch', request)
    const lastBody = () => request.mock.lastCall![1].body

    page.selectSplit(page.lapSplits[1])
    expect(lastBody()).toMatchObject({ startTime: 2, endTime: 603 })
    expect(page.isSelectedSplit(page.lapSplits[1])).toBe(true)
    expect(page.isSelectedSplit(page.lapSplits[0])).toBe(false)
    await flushPromises()
    expect(page.selectedSegmentMetricItems.map((item: any) => item.label)).toEqual([
      'map_duration',
      'map_dist',
      'metrics_avg_hr'
    ])

    page.segmentTab = 'climbs'
    page.selectSplit(page.detectedClimbs[0])
    expect(lastBody()).toMatchObject({ startTime: 1.5, endTime: 580 })

    // The pointer never leaves a row that was tapped
    page.onSplitHover(page.detectedClimbs[0])
    page.onChartSelect([2, 4])
    expect(page.activeHighlightRange).toEqual([2, 4])
  })

  it('gives the room of the map to the charts without a route', async () => {
    const indoor = await mount(
      { data: { id: 'w1', title: 'Trainer' } },
      { data: { time: [0, 1], watts: [200, 210] } }
    )
    expect(indoor.hasRoute).toBe(false)
    expect(indoor.pageTitle).toBe('Trainer')
    expect((await mount({ data: { id: 'w1' } }, { data: recording })).hasRoute).toBe(true)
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

it('tells a failed load of the power peaks from a workout without any', async () => {
  const fetch = vi.fn().mockRejectedValue(new Error('boom'))
  vi.stubGlobal('$fetch', fetch)
  const page = await mount(
    { data: { id: 'w1', title: 'Ride' } },
    { data: { time: [0, 1], watts: [200, 210] } }
  )
  expect(page.peakPowerError).toBeTruthy()

  fetch.mockResolvedValue({ powerCurve: [] })
  await page.fetchPeakPowerWindows()
  expect(page.peakPowerError).toBeNull()
})

it('downloads a GPX with the Japanese workout name supplied by the server', async () => {
  const page = await mount(
    { data: { id: 'w1', title: '丘' } },
    { data: { time: [0, 1], latlng: route } }
  )
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response('<gpx/>', {
        headers: {
          'Content-Disposition':
            'attachment; filename="__w1.gpx"; filename*=UTF-8\'\'%E4%B8%98_w1.gpx'
        }
      })
  )
  const url = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:download')
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  try {
    await page.downloadGPX()
    expect(click.mock.contexts[0]).toMatchObject({ download: '丘_w1.gpx' })
  } finally {
    url.mockRestore()
    click.mockRestore()
  }
})
