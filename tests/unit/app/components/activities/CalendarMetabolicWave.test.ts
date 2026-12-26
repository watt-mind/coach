// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'
import Wave from '../../../../../app/components/activities/CalendarMetabolicWave.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const translate = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) })
  }
})

const week = Array.from({ length: 7 }, (_, index) => ({
  date: new Date(Date.UTC(2026, 0, 5 + index))
}))
const keys = week.map(({ date }) => date.toISOString().slice(0, 10))
const points = week.flatMap(({ date }, index) =>
  Array.from({ length: 25 }, (_, hour) => ({
    dateKey: keys[index]!,
    timestamp: date.getTime() + hour * 3600000,
    time: `${String(hour % 24).padStart(2, '0')}:00`,
    level: index === 2 && hour === 9 ? 71 : 95
  }))
)

const mount = (training: number[], intake: 'logged' | 'assumed' | 'projected' = 'assumed') =>
  mountSuspended(Wave, {
    props: {
      week,
      points,
      waveDays: keys.map((dateKey, index) => ({
        dateKey,
        intake,
        hasWorkout: training.includes(index)
      }))
    },
    global: { stubs: { UTooltip: { template: '<div><slot /></div>' } } }
  })

describe('energy strip of the calendar', () => {
  it('is left out in a week without training or logged food', async () => {
    const wrapper = await mount([])
    expect(wrapper.find('[data-testid="calendar-energy"]').exists()).toBe(false)
  })

  it('names the lowest level of the training day only, and says that it is an estimate', async () => {
    const wrapper = await mount([2])
    expect(wrapper.text().match(/\d+%/g)).toEqual(['71%'])
    expect(wrapper.text()).toContain('metabolic_estimated')
    expect(wrapper.findAll('[role="img"]')[2]!.attributes('aria-label')).toContain(
      'metabolic_from_assumed'
    )
  })

  it('does not call logged food an estimate, and opens a day', async () => {
    const wrapper = await mount([], 'logged')
    expect(wrapper.text()).not.toContain('metabolic_estimated')
    await wrapper.findAll('[role="img"]')[1]!.trigger('click')
    expect(wrapper.emitted('day-click')).toEqual([[week[1]!.date]])
  })
})
