// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { it, expect, vi } from 'vitest'
import WeeklyZoneDetailModal from '../../../../app/components/WeeklyZoneDetailModal.vue'
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))
const openWeek = () =>
  mountSuspended(WeeklyZoneDetailModal, {
    props: {
      modelValue: true,
      streams: [],
      streamsLoading: true,
      weekData: {
        weekNumber: 1,
        completedWorkouts: 1,
        totalDuration: 46800,
        totalDistance: 0,
        totalTSS: 0,
        workoutIds: ['a'],
        activities: [{ id: 'a', type: 'Ride' }]
      },
      userZones: { powerZones: [{ name: 'Easy', min: 0, max: 300 }], hrZones: [] }
    },
    global: {
      stubs: {
        UModal: { template: '<div><slot name="body" /></div>' },
        UTooltip: true,
        UiSportIcon: true
      }
    }
  })
it('waits for the open week and replaces the loading state with the delivered zone times', async () => {
  const modal = await openWeek()
  expect(modal.text()).not.toContain('Easy')
  await modal.setProps({
    streamsLoading: false,
    streams: [{ workoutId: 'a', powerZoneTimes: [1200] }]
  })
  expect(modal.text()).toContain('Easy')
  expect(modal.text()).toContain('20m')
})

it('counts sampled coverage over five minutes for power and heart rate', async () => {
  const modal = await openWeek()
  const data = { workoutId: 'a', time: [0, 600], sampleSeconds: [600, 600] }
  await modal.setProps({ streamsLoading: false, streams: [{ ...data, watts: [200, 200] }] })
  expect(modal.text()).toContain('20m')
  await modal.setProps({
    streams: [{ ...data, heartrate: [120, 120] }],
    userZones: { hrZones: [{ name: 'Aerobic', min: 90, max: 150 }], powerZones: [] }
  })
  expect(modal.text()).toContain('Aerobic')
  expect(modal.text()).toContain('20m')
})

it('shows a sport with other zones in the zones of the rows', async () => {
  const modal = await openWeek()
  const userZones = {
    powerZones: [],
    hrZones: [
      { name: 'Easy', min: 0, max: 150 },
      { name: 'Hard', min: 151, max: 200 }
    ]
  }
  const run = { workoutId: 'a', hrZoneTimes: [0, 0, 1200], powerZoneTimes: null }
  const bar = (name: string) =>
    modal.find(`[aria-label^="${name}:"]`).element.previousElementSibling

  await modal.setProps({
    streamsLoading: false,
    userZones,
    streams: [{ ...run, displayHrZoneTimes: [1200, 0] }]
  })
  expect(bar('Easy')?.textContent).toContain('20m')

  // Without exact times it goes by the samples
  const samples = { time: [0, 600], sampleSeconds: [600, 600], heartrate: [140, 140] }
  await modal.setProps({ streams: [{ ...run, ...samples }] })
  expect(bar('Easy')?.textContent).toContain('20m')

  // and without those a zone above the rows stays in the last one
  await modal.setProps({ streams: [run] })
  expect(bar('Hard')?.textContent).toContain('20m')
})

it('shows power when the heart rate channel only holds zeros', async () => {
  const modal = await openWeek()
  await modal.setProps({
    streamsLoading: false,
    userZones: {
      hrZones: [{ name: 'Aerobic', min: 90, max: 150 }],
      powerZones: [{ name: 'Easy', min: 0, max: 300 }]
    },
    streams: [{ workoutId: 'a', time: [0, 600], heartrate: [0, 0], watts: [200, 200] }]
  })
  expect(modal.text()).toContain('Easy')
  expect(modal.text()).not.toContain('Aerobic')
})

it('offers a retry instead of empty zone bars after a failed request', async () => {
  const modal = await openWeek()
  await modal.setProps({ streamsLoading: false, streamsError: true })
  expect(modal.find('[role="img"]').exists()).toBe(false)
  expect(modal.get('[role="alert"]').text()).toContain('errors_recordings_failed')
  await modal.get('[role="alert"] button').trigger('click')
  expect(modal.emitted('retry-streams')).toHaveLength(1)
})

it('says how many sessions were marked done without a recording', async () => {
  const modal = await openWeek()
  expect(modal.text()).not.toContain('week_zones_marked_done')
  const week = modal.props('weekData')!
  await modal.setProps({ weekData: { ...week, markedDone: [{ duration: 3600 }] } })
  expect(modal.text()).toContain('week_zones_marked_done')
})

it('shows the planned heart rate targets in the heart rate zones', async () => {
  const modal = await openWeek()
  await modal.setProps({
    streamsLoading: false,
    userZones: { powerZones: [], hrZones: [{ name: 'Aerobic', min: 90, max: 200 }] },
    weekData: {
      ...modal.props('weekData')!,
      plannedActivities: [
        {
          type: 'Run',
          structuredWorkout: {
            steps: [{ durationSeconds: 1800, heartRate: { value: 145, units: 'bpm' } }]
          }
        }
      ]
    },
    streams: [{ workoutId: 'a', hrZoneTimes: [1200] }]
  })
  expect(modal.find('[aria-label^="Aerobic:"]').attributes('aria-label')).toContain(
    'week_zones_planned'
  )
  expect(modal.html()).toContain('width: 3.84')
})

it('counts the planned heart rate of a sport with its own zones in the zones of the rows', async () => {
  const modal = await openWeek()
  const own = [
    { name: 'Z1', min: 0, max: 120 },
    { name: 'Z2', min: 121, max: 200 }
  ]
  useUserStore().profile = {
    sportSettings: [{ id: 'run', types: ['Run'], lthr: 170, hrZones: own }]
  } as any
  await modal.setProps({
    streamsLoading: false,
    userZones: {
      powerZones: [],
      hrZones: [
        { name: 'Easy', min: 0, max: 150 },
        { name: 'Hard', min: 151, max: 200 }
      ]
    },
    weekData: {
      ...modal.props('weekData')!,
      plannedActivities: [
        {
          type: 'Run',
          structuredWorkout: {
            steps: [{ durationSeconds: 1800, heartRate: { value: 140, units: 'bpm' } }]
          }
        }
      ]
    },
    streams: [{ workoutId: 'a', hrZoneTimes: [1200] }]
  })
  const planned = (name: string) =>
    modal.find(`[aria-label^="${name}:"]`).html().includes('bg-accented')
  expect(planned('Easy')).toBe(true)
  expect(planned('Hard')).toBe(false)
})

it('counts no power of a sport that has no zones for it', async () => {
  const modal = await openWeek()
  const run = { workoutId: 'a', time: [0, 1], watts: [250, 250], powerZoneTimes: [] }
  await modal.setProps({
    streamsLoading: false,
    streams: [
      { ...run, displayPowerZoneTimes: [] },
      { workoutId: 'b', powerZoneTimes: [1200] }
    ]
  })
  expect(modal.find('[aria-label^="Easy:"]').element.previousElementSibling?.textContent).toContain(
    '20m'
  )
})

const plannedIn = async (props: Record<string, any>, sport: Record<string, any>, type: string) => {
  const modal = await openWeek()
  useUserStore().profile = { sportSettings: [sport] } as any
  const rows = [
    { name: 'Low', min: 0, max: 188 },
    { name: 'High', min: 189, max: 400 }
  ]
  await modal.setProps({
    ftp: 250,
    streamsLoading: false,
    userZones: {
      powerZones: rows,
      hrZones: [
        { name: 'Easy', min: 0, max: 130 },
        { name: 'Hard', min: 131, max: 200 }
      ],
      loadPreference: props.loadPreference
    },
    weekData: {
      ...modal.props('weekData')!,
      plannedActivities: [{ type, structuredWorkout: { steps: [props.step] } }]
    },
    streams: props.streams
  })
  return (name: string) => modal.find(`[aria-label^="${name}:"]`).html().includes('bg-accented')
}

it('counts the planned power of an indoor ride with the indoor FTP (CW-1527)', async () => {
  const planned = await plannedIn(
    {
      step: { durationSeconds: 3600, power: { value: 0.8 } },
      streams: [{ workoutId: 'a', powerZoneTimes: [1200] }]
    },
    { id: 'all', isDefault: true, types: [], ftp: 250, indoorFtp: 200 },
    'VirtualRide'
  )
  expect(planned('Low')).toBe(true)
  expect(planned('High')).toBe(false)
})

it('counts a step by its heart rate target in the heart rate rows (CW-1527)', async () => {
  const planned = await plannedIn(
    {
      loadPreference: 'HR',
      step: {
        durationSeconds: 600,
        primaryTarget: 'power',
        power: { value: 1, units: '%' },
        heartRate: { value: 120, units: 'bpm' }
      },
      streams: [{ workoutId: 'a', hrZoneTimes: [1200] }]
    },
    { id: 'all', isDefault: true, types: [], ftp: 250, lthr: 170 },
    'Ride'
  )
  expect(planned('Easy')).toBe(true)
  expect(planned('Hard')).toBe(false)
})

it('places a zone target of a sport by its own heart rate zones', async () => {
  const own = [
    { name: 'Z1', min: 0, max: 120 },
    { name: 'Z2', min: 121, max: 140 }
  ]
  const modal = await openWeek()
  useUserStore().profile = {
    sportSettings: [{ id: 'run', types: ['Run'], lthr: 170, hrZones: own }]
  } as any
  await modal.setProps({
    streamsLoading: false,
    userZones: {
      powerZones: [],
      hrZones: [
        { name: 'Easy', min: 0, max: 150 },
        { name: 'Hard', min: 151, max: 200 }
      ]
    },
    weekData: {
      ...modal.props('weekData')!,
      plannedActivities: [
        {
          type: 'Run',
          structuredWorkout: {
            steps: [{ durationSeconds: 1200, heartRate: { value: 2, units: 'zone' } }]
          }
        }
      ]
    },
    streams: [{ workoutId: 'a', hrZoneTimes: [1200] }]
  })
  const planned = (name: string) =>
    modal.find(`[aria-label^="${name}:"]`).html().includes('bg-accented')
  expect(planned('Easy')).toBe(true)
  expect(planned('Hard')).toBe(false)
})

it('counts no running power zone in the cycling zones', async () => {
  const planned = await plannedIn(
    {
      step: { durationSeconds: 1800, power: { value: 2, units: 'zone' } },
      streams: [{ workoutId: 'a', powerZoneTimes: [1200] }]
    },
    { id: 'all', isDefault: true, types: [], ftp: 250 },
    'Run'
  )
  expect(planned('Low')).toBe(false)
  expect(planned('High')).toBe(false)
})

it('leaves a run without power zones of its own out of the planned cycling rows', async () => {
  useUserStore().user = {} as any
  const powerZones = [
    { name: 'Easy', min: 0, max: 150 },
    { name: 'Hard', min: 151, max: 250 }
  ]
  ;(useUserStore() as any).profile = {
    sportSettings: [{ isDefault: true, types: [], ftp: 250, powerZones }]
  }
  const plan = (type: string) => ({
    type,
    structuredWorkout: {
      steps: [{ durationSeconds: 1800, power: { value: 200, units: 'W' } }]
    }
  })
  const modal = await openWeek()
  const week = (type: string) => ({
    weekData: {
      weekNumber: 1,
      completedWorkouts: 0,
      totalDuration: 0,
      plannedDuration: 1800,
      totalDistance: 0,
      totalTSS: 0,
      workoutIds: [],
      activities: [],
      plannedActivities: [plan(type)]
    },
    userZones: { powerZones, hrZones: [{ name: 'Aerobic', min: 0, max: 200 }] },
    streamsLoading: false
  })
  await modal.setProps(week('Ride'))
  expect(modal.find('[aria-label^="Hard:"]').attributes('aria-label')).toContain(
    'week_zones_planned'
  )
  expect(modal.text()).toContain('week_zones_power_distribution')
  await modal.setProps(week('Run'))
  // No planned power, and no heart rate target either: nothing planned is shown
  expect(modal.text()).toContain('week_zones_hr_distribution')
  expect(modal.html()).not.toContain('bg-accented')
})
