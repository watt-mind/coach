// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'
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

type Intake = 'logged' | 'partial' | 'assumed' | 'projected'
const mount = (
  training: number[],
  intake: Intake | ((index: number) => Intake) = 'assumed',
  props: Record<string, unknown> = {}
) =>
  mountSuspended(Wave, {
    props: {
      week,
      points,
      waveDays: keys.map((dateKey, index) => ({
        dateKey,
        intake: typeof intake === 'function' ? intake(index) : intake,
        hasWorkout: training.includes(index)
      })),
      ...props
    } as any,
    global: { stubs: { UTooltip: { template: '<div><slot /></div>' } } }
  })
const label = (wrapper: any, index: number) =>
  wrapper.findAll('[role="img"]')[index].attributes('aria-label')

afterEach(() => vi.useRealTimers())

describe('energy strip of the calendar', () => {
  it('is left out in a week without training or logged food', async () => {
    const wrapper = await mount([])
    expect(wrapper.find('[data-testid="calendar-energy"]').exists()).toBe(false)
  })

  it('names the lowest level of the training day only, and says that it is an estimate', async () => {
    const wrapper = await mount([2])
    expect(wrapper.text().match(/\d+%/g)).toEqual(['71%'])
    expect(wrapper.text()).toContain('metabolic_estimated')
    expect(label(wrapper, 2)).toContain('metabolic_from_assumed')
  })

  it('does not call logged food an estimate, and opens a day', async () => {
    const wrapper = await mount([], 'logged')
    expect(wrapper.text()).not.toContain('metabolic_estimated')
    await wrapper.findAll('[role="img"]')[1]!.trigger('click')
    expect(wrapper.emitted('day-click')).toEqual([[week[1]!.date]])
  })

  it('stays an estimate when only one of the days shown is logged', async () => {
    const wrapper = await mount([2], (index) => (index === 0 ? 'logged' : 'assumed'))
    expect(wrapper.text()).toContain('metabolic_estimated')
  })

  it('draws the rest of today as a forecast, also after a logged meal', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 7, 6), toFake: ['Date'] })
    const wrapper = await mount([2], 'partial')
    const parts = wrapper
      .findAll('[role="img"]')
      .map((day) => day.findAll('path[stroke-width]').map((path) => Boolean(path.attributes('d'))))
    expect(parts[1]).toEqual([true, false])
    expect(parts[2]).toEqual([true, true])
    expect(parts[3]).toEqual([false, true])
    expect(label(wrapper, 1)).toContain('metabolic_from_partial')
    expect(label(wrapper, 2)).toContain('metabolic_from_projected')
  })

  it('says in words that a level is low', async () => {
    const low = points.map((point) => (point.level === 71 ? { ...point, level: 35 } : point))
    const wrapper = await mount([2], 'assumed', { points: low })
    expect(label(wrapper, 2)).toContain('metabolic_low_fuel')
    expect(label(wrapper, 1)).not.toContain('metabolic_low_fuel')
  })

  it('keeps its row while it loads, and says when that failed', async () => {
    const empty = { points: undefined, waveDays: undefined }
    const trained = week.map((day) => ({ ...day, activities: [{ source: 'completed' }] }))
    const shown = async (props: Record<string, unknown>) =>
      (await mount([], 'assumed', { ...empty, ...props })).text()
    expect(await shown({ week: trained, status: 'pending' })).toContain('metabolic_title')
    expect(await shown({ week: trained, status: 'error' })).toContain('metabolic_failed')
    expect(await shown({ week, status: 'pending' })).toBe('')
    expect(await shown({ week: trained, status: 'success' })).toBe('')
  })
})
