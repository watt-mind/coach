// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { expect, it, vi } from 'vitest'

import RunView from '../../../../../../app/components/workouts/planned/RunView.vue'
import WorkoutRunChart from '../../../../../../app/components/workouts/WorkoutRunChart.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = (key: string) => key
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

const sportSettings = { ftp: 250, lthr: 160, thresholdPace: 4 }
const intensity = async (steps: any[], settings: any = sportSettings) => {
  const wrapper = await mountSuspended(RunView, {
    shallow: true,
    props: { workout: { type: 'Run', structuredWorkout: { steps } }, sportSettings: settings }
  })
  return wrapper.findAll('dd')[1]!.text()
}

it.each([
  ['watts', { power: { value: 200, units: 'W' } }, '80%'],
  ['a range of watts', { power: { range: { start: 200, end: 250 }, units: 'w' } }, '90%'],
  ['percent', { power: { value: 85, units: '%' } }, '85%'],
  ['bpm', { heartRate: { value: 144, units: 'bpm' } }, '90%']
])('reads %s as a share of the threshold', async (_name, target, expected) => {
  expect(await intensity([{ durationSeconds: 600, ...target }])).toBe(expected)
})

it('does not read watts as percent without an FTP', async () => {
  expect(await intensity([{ durationSeconds: 600, power: { value: 200, units: 'W' } }], {})).toBe(
    '75%'
  )
})

it('counts the steps of a repeat', async () => {
  const steps = [
    {
      reps: 2,
      steps: [
        { durationSeconds: 60, power: { value: 1, units: '%' } },
        { durationSeconds: 60, power: { value: 0.5, units: '%' } }
      ]
    }
  ]
  expect(await intensity(steps)).toBe('75%')
  expect(await intensity([steps[0]!.steps[0]!, ...steps])).toBe('80%')
})

it('shows a one-leg cadence as steps per minute', async () => {
  const wrapper = await mountSuspended(WorkoutRunChart, {
    global: { stubs: { UTooltip: true } },
    props: {
      workout: {
        type: 'Run',
        structuredWorkout: {
          steps: [
            { name: 'One leg', durationSeconds: 60, cadence: 88, power: { value: 0.8 } },
            { name: 'Both', durationSeconds: 60, cadence: 170, power: { value: 0.8 } }
          ]
        }
      },
      sportSettings
    }
  })
  expect(wrapper.text()).toContain('176 spm')
  expect(wrapper.text()).toContain('170 spm')
  expect(wrapper.text()).not.toContain('88 ')
})

it('shows the planned distance when a step has no known speed', async () => {
  const total = async (distanceMeters?: number) => {
    const wrapper = await mountSuspended(RunView, {
      shallow: true,
      props: {
        workout: {
          type: 'Run',
          distanceMeters,
          structuredWorkout: {
            steps: [
              { type: 'Warmup', durationSeconds: 600, rpe: 3 },
              { type: 'Active', distance: 1000 }
            ]
          }
        },
        sportSettings
      }
    })
    return wrapper.findAll('dd')[0]!.text()
  }
  expect(await total(5000)).toMatch(/^5(\.0)? /)
  expect(await total()).toBe('-')
})

it.each([
  ['min/mi', { value: 8, units: 'min/mi' }, 480, '1.6', '100%'],
  ['seconds per km', { value: 300, units: 'sec/km' }, 1800, '6', '90%']
])('reads a pace in %s', async (_name, pace, durationSeconds, kilometres, share) => {
  const wrapper = await mountSuspended(RunView, {
    shallow: true,
    props: {
      workout: { type: 'Run', structuredWorkout: { steps: [{ durationSeconds, pace }] } },
      sportSettings: { thresholdPace: _name === 'min/mi' ? 3.3528 : 3.7037 }
    }
  })
  const [distance, intensityText] = wrapper.findAll('dd').map((dd) => dd.text())
  expect(distance).toMatch(new RegExp(`^${kilometres.replace('.', '\\.')}(\\.0+|\\d)? `))
  expect(intensityText).toBe(share)
})
