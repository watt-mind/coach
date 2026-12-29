// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

import AdvancedWorkoutMetrics from '../../../../app/components/AdvancedWorkoutMetrics.vue'
import ExecutionChart from '../../../../app/components/workouts/detail/ExecutionChart.vue'
import IntervalsAnalysis from '../../../../app/components/IntervalsAnalysis.vue'
import PacingAnalysis from '../../../../app/components/PacingAnalysis.vue'
import PowerCurveChart from '../../../../app/components/PowerCurveChart.vue'
import WorkoutChart from '../../../../app/components/workouts/WorkoutChart.vue'
import StreamChartModal from '../../../../app/components/charts/streams/StreamChartModal.vue'
import WorkoutVerdict from '../../../../app/components/workouts/detail/WorkoutVerdict.vue'
import ZoneChart from '../../../../app/components/ZoneChart.vue'

const { profile } = vi.hoisted(() => ({ profile: { distanceUnits: 'Kilometers' } as any }))
mockNuxtImport('useUserStore', () => () => ({ profile, user: null }))

vi.mock('vue-chartjs', () => {
  const chart = (name: string) =>
    defineComponent({ name, props: ['data', 'options'], template: '<canvas />' })
  return { Line: chart('Line'), Bar: chart('Bar'), Scatter: chart('Scatter') }
})
vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: ref((key: string) => `[${key}]`) }),
  useTolgee: () => ref({ getLanguage: () => 'en' })
}))

afterEach(() => {
  vi.unstubAllGlobals()
  profile.distanceUnits = 'Kilometers'
})

const respond = (answer: (url: string) => unknown) => {
  const fetch = vi.fn(async (url: string) => answer(url))
  vi.stubGlobal('$fetch', fetch)
  return fetch
}

describe('failed charts', () => {
  it.each([
    ['power curve', PowerCurveChart, '[chart_load_failed]', '[chart_empty]'],
    ['advanced metrics', AdvancedWorkoutMetrics, '[advanced_load_failed]', '[zone_no_streams]']
  ])(
    'the %s offers a retry, and says so when there is no data',
    async (_n, chart, failed, none) => {
      let isDown = true
      respond(() => {
        if (isDown) throw new Error('down')
        return { current: [], allTime: [] }
      })
      const wrapper = await mountSuspended(chart as any, { props: { workoutId: 'w1' } })
      await flushPromises()
      expect(wrapper.text()).toContain(failed)
      expect(wrapper.text()).not.toContain(none)

      isDown = false
      await wrapper.get('button').trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain(none)
    }
  )
})

describe('advanced metrics per sport', () => {
  const analysis = (power: number[]) => ({
    chartData: { time: [0, 1], power, heartrate: [120, 121], pace: [3, 3] },
    advanced: {
      ftpUsed: 250,
      surges: [],
      quadrants: null,
      coasting: null,
      wPrime: null,
      decoupling: null
    }
  })
  const open = async (activityType: string, power: number[] = []) =>
    (
      await mountSuspended(AdvancedWorkoutMetrics, {
        props: { workoutId: 'w1', activityType, analysis: analysis(power) }
      })
    ).text()

  it('has the pedaling and coasting cards only on a ride', async () => {
    const [ride, run] = [await open('Ride', [200, 210]), await open('Run', [200, 210])]
    for (const card of ['[advanced_quadrant_title]', '[advanced_coasting_title]']) {
      expect(ride).toContain(card)
      expect(run).not.toContain(card)
    }
  })

  it('has no pedaling card on a ride without power', async () => {
    expect(await open('Ride')).not.toContain('[advanced_quadrant_title]')
  })

  it('claims no zero surges without power', async () => {
    expect(await open('Run')).not.toContain('[advanced_surges_matches]')
  })
})

describe('intervals chart', () => {
  const analysis = (extra: object) => ({
    intervals: [],
    chartData: { time: [0, 1], power: [], heartrate: [120, 121], pace: [3.21, 3.3] },
    peaks: { power: [], heartrate: [], pace: [{ duration: 60, value: 4, metric: 'pace' }] },
    ...extra
  })
  const open = async (extra: object) => {
    const wrapper = await mountSuspended(IntervalsAnalysis, {
      props: { workoutId: 'w1', analysis: analysis(extra) }
    })
    await flushPromises()
    return wrapper
  }

  it('draws the metric the intervals were found in', async () => {
    const wrapper = await open({ detectionMetric: 'pace' })
    const { data, options } = wrapper.findComponent({ name: 'Line' }).props() as any

    expect(data.datasets[0].label).toBe('[intervals_card_pace]')
    const label = options.plugins.tooltip.callbacks.label
    expect(label({ dataset: { label: 'Pace' }, parsed: { y: 3.21 } })).toBe('Pace: 5:12/km')
  })

  it.each([
    ['Miles', 22.37, 'mph'],
    ['Kilometers', 36, 'km/h']
  ] as const)(
    'plots interval speeds in the owner’s units for %s',
    async (ownerUnits, speed, unit) => {
      const chartData = { time: [0, 1], pace: [10, null] }
      const wrapper = await mountSuspended(IntervalsAnalysis, {
        props: {
          workoutId: 'w1',
          ownerUnits,
          analysis: analysis({ chartData, workoutType: 'Ride', detectionMetric: 'pace' })
        }
      })
      await flushPromises()
      const { data, options } = wrapper.findComponent({ name: 'Line' }).props() as any
      expect(data.datasets[0].label).toBe('[detail_velocity]')
      expect(data.datasets[0].data[0]).toBeCloseTo(speed, 2)
      expect(data.datasets[0].data[1]).toBeNull()
      expect(options.scales.y.ticks.callback(speed)).toContain(unit)
      expect(
        options.plugins.tooltip.callbacks.label({
          dataset: data.datasets[0],
          dataIndex: 0,
          parsed: { y: speed }
        })
      ).toContain(unit === 'mph' ? '22.4 mph' : '36.0 km/h')
      expect(chartData.pace[0]).toBe(10)
    }
  )

  it('names no five-minute peak that the recording does not have', async () => {
    expect((await open({ detectionMetric: 'pace' })).text()).not.toContain(
      '[intervals_card_peak_5min]'
    )
  })
})

it.each([
  ['interval', IntervalsAnalysis, '[intervals_card_load_failed]'],
  ['advanced', AdvancedWorkoutMetrics, '[advanced_load_failed]']
])(
  'the %s section tells when an outdated analysis cannot be replaced',
  async (_name, card, text) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('$fetch', vi.fn().mockRejectedValue(new Error('down')))
    const wrapper = await mountSuspended(card as any, {
      props: { workoutId: 'w1', analysis: { intervals: [] } }
    })
    await wrapper.setProps({ analysis: null })
    await flushPromises()
    vi.unstubAllGlobals()
    expect(wrapper.text()).toContain(text)
  }
)

describe('splits of a shared run', () => {
  it('are in the unit of the viewer', async () => {
    profile.distanceUnits = 'Miles'
    const wrapper = await mountSuspended(PacingAnalysis, {
      props: {
        workoutId: 'w1',
        activityType: 'Run',
        streamData: {
          avgPacePerKm: 5,
          lapSplits: [{ lap: 1, distance: 1000, time: 300, pace: '5:00/km', paceSeconds: 300 }]
        }
      }
    })

    const table = async () => {
      if (!wrapper.find('table').exists()) {
        await wrapper.get('button[aria-expanded]').trigger('click')
      }
      return wrapper.get('table').text()
    }
    expect(await table()).toContain('8:03')
  })
})

describe('stream dialog', () => {
  const stubs = { UModal: { template: '<div><slot name="body" /></div>' }, BaseStreamChart: true }
  const open = (props: object) =>
    mountSuspended(StreamChartModal, {
      props: { open: true, workoutId: 'w1', title: 'Stream', activityType: 'Run', ...props } as any,
      global: { stubs }
    })

  it('loads when it is mounted open and keeps every value beside its time', async () => {
    respond(() => ({ streams: { time: [0, 1, 2, 3], heartrate: [120, null, 0, 140] } }))
    const wrapper = await open({ streamKey: 'heartrate' })
    await flushPromises()

    expect((wrapper.vm as any).displayStreamData).toEqual([120, null, null, 140])
    expect((wrapper.vm as any).average).toMatch(/^130/)
  })

  it('shows whether the athlete was moving', async () => {
    respond(() => ({ streams: { time: [0, 1], moving: [true, false] } }))
    const wrapper = await open({ streamKey: 'moving' })
    await flushPromises()

    expect((wrapper.vm as any).displayStreamData).toEqual([1, 0])
  })

  it('ignores the late answer for the stream chosen before', async () => {
    const answers: ((value: unknown) => void)[] = []
    vi.stubGlobal(
      '$fetch',
      vi.fn(() => new Promise((resolve) => answers.push(resolve)))
    )
    const wrapper = await open({ streamKey: 'heartrate' })
    await wrapper.setProps({ streamKey: 'watts' })
    const streams = { time: [0], heartrate: [120], watts: [250] }
    answers[1]!({ streams })
    await flushPromises()
    answers[0]!({ streams: { time: [0], watts: [1] } })
    await flushPromises()

    expect((wrapper.vm as any).displayStreamData).toEqual([250])
  })
})

describe('route in the stream dialog', () => {
  it('keeps a sample without a position in its place', async () => {
    const latlng = [[47, 19], null, [47.1, 19.1], [47.2, 19.2]]
    respond(() => ({ streams: { time: [0, 1, 2, 3], latlng } }))
    const wrapper = await mountSuspended(StreamChartModal, {
      props: { open: true, workoutId: 'w1', title: 'Route', streamKey: 'latlng' } as any,
      global: { stubs: { UModal: true } }
    })
    await flushPromises()

    expect((wrapper.vm as any).routeSamples).toEqual(latlng)
    expect((wrapper.vm as any).gpsCoordinates).toHaveLength(3)
  })
})

describe('open power curve', () => {
  it('loads again when the recording of the workout is replaced', async () => {
    const fetch = respond(() => ({ hasPowerData: false }))
    const wrapper = await mountSuspended(PowerCurveChart, {
      props: { workoutId: 'w1', recordingVersion: 'first' }
    })
    await flushPromises()
    await wrapper.setProps({ recordingVersion: 'second' })
    await flushPromises()

    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

describe('execution chart of a long recording', () => {
  it('keeps a short effort and a short planned step', async () => {
    const time = Array.from({ length: 50400 }, (_, i) => i)
    const watts = time.map((t) => (t >= 100 && t < 140 ? 500 : 150))
    const wrapper = await mountSuspended(ExecutionChart, {
      props: {
        streams: { time, watts },
        metric: 'power',
        plannedBlocks: [
          { start: 0, end: 1003, from: 150, to: 150 },
          { start: 1003, end: 1008, from: 400, to: 400 },
          { start: 1008, end: 50400, from: 150, to: 150 }
        ],
        formatValue: (value: number) => String(value)
      } as any
    })
    const [recorded, planned] = (wrapper.vm as any).chartData.datasets

    expect(Math.max(...recorded.data.map(({ y }: any) => y))).toBe(500)
    expect(planned.data).toContainEqual({ x: 1003, y: 400 })
    // The tooltip pairs the lines by position; only the plan goes on past the recording
    expect(planned.data.slice(0, recorded.data.length).map(({ x }: any) => x)).toEqual(
      recorded.data.map(({ x }: any) => x)
    )
    expect(recorded.data.length).toBeLessThan(3000)
  })
})

describe('zone chart', () => {
  const zones = [100, 120, 140, 160, 170, 180, 220].map((max, i, all) => ({
    name: `Z${i + 1}`,
    min: i ? all[i - 1]! + 1 : 0,
    max
  }))
  const open = async (heartrate: number[]) => {
    respond(() => ({
      profile: { sportSettings: [{ isDefault: true, types: [], hrZones: zones }] }
    }))
    const wrapper = await mountSuspended(ZoneChart, {
      props: {
        workoutId: 'w1',
        activityType: 'Ride',
        streamData: { time: heartrate.map((_, i) => i), heartrate }
      }
    })
    await flushPromises()
    await vi.waitFor(() => expect((wrapper.vm as any).totalTime).toBeGreaterThan(0))
    return wrapper
  }

  it('counts the zones above the fifth as hard', async () => {
    const session = (hard: number) => Array.from({ length: 20 }, (_, i) => (i < 15 ? 90 : hard))
    const profileOf = async (hard: number) =>
      ((await open(session(hard))).vm as any).trainingProfile

    expect((await profileOf(200)).type).toBe('Polarized')
    expect((await profileOf(165)).type).toBe('Polarized')
  })

  it('reads the workout again when the page has a new one', async () => {
    const wrapper = await open([90, 90])
    await wrapper.setProps({ streamData: { time: [0, 1, 2, 3], heartrate: [90, 90, 90, 90] } })
    await flushPromises()

    expect((wrapper.vm as any).totalTime).toBe(4)
  })
})

describe('verdict on a workout', () => {
  const open = async (workout: object) =>
    (
      await mountSuspended(WorkoutVerdict, {
        props: {
          workout: { id: 'w1', type: 'Ride', date: '2026-03-01T08:00:00Z', ...workout },
          numbers: [],
          analyzing: false,
          comparing: false,
          unlinking: false,
          publishing: false,
          canPublish: false,
          canAnalyzeAgain: false
        }
      })
    ).text()

  it('says that the comparison failed instead of showing the stored error', async () => {
    const text = await open({
      plannedWorkout: { id: 'p1', title: 'Easy' },
      planAdherence: {
        plannedWorkoutId: 'p1',
        analysisStatus: 'FAILED',
        summary: 'Analysis failed: connection refused',
        overallScore: 90
      }
    })

    expect(text).toContain('[detail_adherence_failed]')
    expect(text).toContain('[verdict_compare_again]')
    expect(text).not.toContain('connection refused')
  })

  it('does not call an analysis pending that was skipped for lack of data', async () => {
    const text = await open({ aiAnalysisStatus: 'SKIPPED_EMPTY' })

    expect(text).toContain('[analysis_empty_title]')
    expect(text).not.toContain('[detail_audit_pending]')
  })
})

describe('main set of a planned swim', () => {
  it('gives the pace per 100 m (CW-1527)', async () => {
    const work = { type: 'Active', durationSeconds: 300, pace: { value: 1, units: 'ratio' } }
    const rest = { type: 'Rest', durationSeconds: 60, pace: { value: 0.6, units: 'ratio' } }
    const wrapper = await mountSuspended(WorkoutChart, {
      shallow: true,
      props: {
        workout: { type: 'Swim', structuredWorkout: { steps: [work, rest, work, rest, work] } },
        sportSettings: { thresholdPace: 1, loadPreference: 'PACE' }
      }
    })
    const vm = wrapper.vm as any
    expect(vm.chartPreference).toBe('pace')
    expect(JSON.stringify(vm.mainSet)).not.toContain('/km')
    expect(vm.getAvgValue(work)).toBe('1:40')
    expect(vm.paceUnit).toBe('/100 m')
  })
})
