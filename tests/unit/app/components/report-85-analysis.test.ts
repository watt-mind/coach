// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import WorkoutMessagesTimeline from '../../../../app/components/workouts/WorkoutMessagesTimeline.vue'
import AnalysisFacts from '../../../../app/components/workouts/detail/AnalysisFacts.vue'
import DensityHeatmap from '../../../../app/components/analytics/DensityHeatmap.vue'
import { canShowDifference } from '../../../../app/utils/analytics-series-units'

vi.mock('@tolgee/vue', async (original) => {
  const t = (key: string) => key
  ;(t as any).value = t
  return {
    ...(await original<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

const work = { name: 'Work', type: 'Active', durationSeconds: 120, power: { value: 1.1 } }
const recovery = { name: 'Recovery', type: 'Rest', durationSeconds: 60, power: { value: 150 } }
const cooldown = {
  name: 'Cooldown',
  type: 'Cooldown',
  durationSeconds: 300,
  heartRate: { value: 0.6 }
}

const timeline = async (timestamps: number[]) => {
  const wrapper = await mountSuspended(WorkoutMessagesTimeline, {
    shallow: true,
    props: {
      workout: {
        steps: [{ reps: 3, steps: [work, recovery] }, cooldown],
        messages: timestamps.map((timestamp) => ({ timestamp, text: 'Go' }))
      },
      plannedWorkout: { type: 'Ride' },
      sportSettings: { ftp: 250 }
    }
  })
  return (wrapper.vm as any).$.setupState.timelineItems.map((item: any) => [
    item.step?.name,
    item.zone
  ])
}

describe('workout messages', () => {
  it('belong to the step performed at that time within repeats', async () => {
    expect(await timeline([210, 550])).toEqual([
      ['Work', 'Z5'],
      ['Cooldown', undefined]
    ])
  })

  it('show the zone of a watt target against the FTP', async () => {
    expect(await timeline([130])).toEqual([['Recovery', 'Z2']])
  })
})

describe('analysis facts', () => {
  it('shows hit rates as percentages', async () => {
    const wrapper = await mountSuspended(AnalysisFacts, {
      shallow: true
    })
    const format = (wrapper.vm as any).$.setupState.formatFactValue

    expect(format(75, 'workIntervalHitRate')).toBe('75%')
    expect(format(66.7, 'recoveryHitRate')).toBe('66.7%')
  })
})

describe('difference of two series', () => {
  it('needs the same unit', () => {
    expect(canShowDifference({ metrics: [{ field: 'hrv' }, { field: 'restingHr' }] })).toBe(false)
    expect(canShowDifference({ metrics: [{ field: 'carbs' }, { field: 'carbsGoal' }] })).toBe(true)
    expect(canShowDifference({ metrics: [{ field: 'tss' }, { field: 'trainingLoad' }] })).toBe(true)
  })

  it('is there for one metric of two athletes', () => {
    expect(canShowDifference({ metrics: [{ field: 'averageWatts' }] })).toBe(true)
  })

  it('needs one field where there is no unit', () => {
    const fields = [{ field: 'intensity' }, { field: 'efficiencyFactor' }]
    expect(canShowDifference({ metrics: fields })).toBe(false)
    expect(canShowDifference({ comparison: { field: 'watts' } })).toBe(true)
  })
})

describe('density chart', () => {
  it('says what is missing when there is nothing to draw', async () => {
    const wrapper = await mountSuspended(DensityHeatmap, {
      shallow: true,
      props: {
        config: { analysis: { xField: 'cadence' } },
        data: { matrix: [], xLabels: [], yLabels: [] }
      }
    })
    await nextTick()

    expect(wrapper.find('canvas').exists()).toBe(false)
    expect(wrapper.html()).toContain('density_empty_cadence')
  })
})
