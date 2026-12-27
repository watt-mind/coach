// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'

import MiniWorkoutChart from '../../../../../app/components/workouts/MiniWorkoutChart.vue'

vi.mock('@tolgee/vue', async () => {
  const { ref } = await import('vue')
  return { useTranslate: () => ({ t: ref((key: string) => key) }) }
})

const target = async (sportSettings: any, heartRate: any) => {
  const wrapper = await mountSuspended(MiniWorkoutChart, {
    props: { workout: { steps: [] }, preference: 'hr', sportSettings } as any,
    shallow: true
  })
  return (wrapper.vm as any).normalizeHrTarget(heartRate)
}

describe('MiniWorkoutChart heart rate', () => {
  it('scales bpm by the threshold heart rate and assumes none when it is not set', async () => {
    const bpm = { value: 144, units: 'bpm' }
    expect(await target({ lthr: 160 }, bpm)).toEqual({ value: 0.9 })
    expect(await target({}, bpm)).toBeNull()
    expect(await target({}, { value: 0.8, units: 'LTHR' })).toMatchObject({ value: 0.8 })
  })
})

describe('MiniWorkoutChart cadence', () => {
  it.each([
    ['Run', 88, '@ 176 spm'],
    ['Ride', 88, '@ 88 rpm']
  ])('labels the cadence of a %s with its own unit', async (type, cadence, expected) => {
    const wrapper = await mountSuspended(MiniWorkoutChart, {
      props: { workout: { type, steps: [] } } as any,
      shallow: true
    })
    const step = { name: 'Main', durationSeconds: 600, cadence }

    expect((wrapper.vm as any).tooltipText(step)).toContain(expected)
  })
})

vi.mock('~/utils/strengthWorkout', { spy: true })
it('renders ordinary intervals without constructing strength blocks', async () => {
  const { normalizeStrengthBlocks } = await import('~/utils/strengthWorkout')
  vi.mocked(normalizeStrengthBlocks).mockClear()
  await mountSuspended(MiniWorkoutChart, {
    props: {
      workout: {
        type: 'Ride',
        structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 120 }] }
      }
    },
    shallow: true
  })
  expect(normalizeStrengthBlocks).not.toHaveBeenCalled()
})

it('gives a carry and a hold of the same length the same share of a strength chart', async () => {
  const block = (prescriptionMode: string, value: string) => ({
    type: 'single_exercise',
    steps: [{ name: 'Lift', prescriptionMode, defaultRest: '0s', setRows: [{ value }] }]
  })
  const wrapper = await mountSuspended(MiniWorkoutChart, {
    props: {
      workout: {
        type: 'WeightTraining',
        structuredWorkout: {
          blocks: [block('distance_meters', '150'), block('duration', '100')]
        }
      }
    },
    shallow: true
  })

  expect((wrapper.vm as any).strengthSegments.map((s: any) => s.widthPct)).toEqual([50, 50])
})

describe('MiniWorkoutChart distance steps', () => {
  it('gives a swim repeat planned by distance its width, not only its rest', async () => {
    const workout = {
      type: 'Swim',
      structuredWorkout: {
        steps: [{ reps: 6, steps: [{ type: 'Active', distance: 91.44, restSeconds: 20 }] }]
      }
    }
    const wrapper = await mountSuspended(MiniWorkoutChart, {
      props: { workout } as any,
      shallow: true
    })
    const steps = (wrapper.vm as any).chartSteps
    const swims = steps.filter((step: any) => step.type === 'Active')

    expect(swims).toHaveLength(6)
    expect(swims[0].durationSeconds).toBeGreaterThan(60)
  })
})

it('shows the target of a set on each of its steps', async () => {
  const wrapper = await mountSuspended(MiniWorkoutChart, {
    props: {
      workout: {
        type: 'Ride',
        structuredWorkout: {
          steps: [
            {
              reps: 2,
              power: { value: 0.9, units: '%' },
              steps: [{ type: 'Active', durationSeconds: 60 }]
            }
          ]
        }
      }
    } as any,
    shallow: true
  })
  expect((wrapper.vm as any).chartSteps.map((s: any) => s.power?.value)).toEqual([0.9, 0.9])
})
