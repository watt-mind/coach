// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'
import DayIntake from '../../../../../app/components/nutrition/DayIntake.vue'
import FuelingTimeline from '../../../../../app/components/nutrition/FuelingTimeline.vue'
import NextFueling from '../../../../../app/components/nutrition/NextFueling.vue'
import UpcomingFuelingFeed from '../../../../../app/components/nutrition/UpcomingFuelingFeed.vue'
import WindowBlock from '../../../../../app/components/nutrition/WindowBlock.vue'
import { mapNutritionToTimeline } from '../../../../../app/utils/nutrition-timeline'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const en: Record<string, any> = (await import('~/i18n/en/nutrition.json')).default
  const translate = (key: string, params?: Record<string, unknown>) =>
    String(en[key] ?? key).replace(/\{(\w+)\}/g, (match, name) => String(params?.[name] ?? match))
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})
mockNuxtImport('useFormat', () => () => ({
  timezone: { value: 'UTC' },
  formatDate: (date: string | Date, format?: string) =>
    format === 'yyyy-MM-dd'
      ? new Date(date).toISOString().slice(0, 10)
      : new Date(date).toISOString().slice(11, 16)
}))

const text = (wrapper: { text: () => string }) => wrapper.text().replace(/\s+/g, ' ')
const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60000).toISOString()

const dinner = (overrides = {}) => ({
  type: 'DAILY_BASE',
  slotName: 'Dinner',
  windowKey: 'DAILY_BASE:dinner',
  startTime: inMinutes(-10),
  endTime: inMinutes(50),
  targetCarbs: 72,
  requiredCarbs: 72,
  carryoverCredit: 0,
  ...overrides
})

describe('NextFueling', () => {
  const mount = (feed: any) => mountSuspended(NextFueling, { props: { feed } })

  it('presents the suggested amount as the first portion of the window target', async () => {
    const wrapper = await mount({
      nextWindow: dinner(),
      suggestedIntake: { carbs: 30, absorptionType: 'RAPID' },
      dailyCarbStatus: { reached: false }
    })

    expect(text(wrapper)).toContain('72 g carbs')
    expect(text(wrapper)).toContain('· Dinner')
    expect(text(wrapper)).toContain('Start with 30 g now and eat the rest by')
  })

  it('asks only for what is still missing and names what already counts', async () => {
    const wrapper = await mount({
      nextWindow: dinner({ requiredCarbs: 40 }),
      suggestedIntake: { carbs: 40, absorptionType: 'BALANCED' },
      dailyCarbStatus: { reached: false }
    })

    expect(text(wrapper)).toContain('40 g carbs')
    expect(text(wrapper)).toContain('32 of 72 g already covered')
    expect(text(wrapper)).not.toContain('Start with')
  })

  it('asks for meal ideas for the whole amount', async () => {
    const wrapper = await mount({
      nextWindow: dinner(),
      suggestedIntake: { carbs: 30, absorptionType: 'RAPID' }
    })
    await wrapper
      .findAll('button')
      .find((button) => button.text().includes('Get meal ideas'))!
      .trigger('click')

    expect(wrapper.emitted('ideas')![0]![0]).toMatchObject({
      type: 'DAILY_BASE',
      windowKey: 'DAILY_BASE:dinner',
      targetCarbs: 72
    })
  })
})

describe('NextFueling with a planned meal', () => {
  const lockedMeal = {
    title: 'Rice bowl',
    totals: { carbs: 60 },
    ingredients: [{ item: 'rice', quantity: 100, unit: 'g' }]
  }
  const mount = (window: any, feed = {}) =>
    mountSuspended(NextFueling, {
      props: { feed: { dateKey: '2026-07-21', nextWindow: dinner(window), ...feed } }
    })

  it('shows and replaces only what is left of a meal eaten in part', async () => {
    const wrapper = await mount({
      lockedMeal,
      plannedCarbs: 30,
      targetProtein: 20,
      targetKcal: 400
    })
    expect(text(wrapper)).toContain('30 g carbs')
    expect(text(wrapper)).toContain('50g rice')

    ;(wrapper.vm as any).openIdeas()
    expect(wrapper.emitted('ideas')![0]![0]).toMatchObject({
      date: '2026-07-21',
      targetCarbs: 30,
      targetProtein: 10,
      targetKcal: 200
    })
  })

  it('shows a meal planned with tomorrow although the goal of today is reached', async () => {
    const wrapper = await mount(
      { lockedMeal, plannedCarbs: 60, planDate: '2026-07-22' },
      { dailyCarbStatus: { reached: true } }
    )
    expect(wrapper.find('[data-testid="next-fueling"]').attributes('data-state')).toBe('meal')

    ;(wrapper.vm as any).openIdeas()
    expect(wrapper.emitted('ideas')![0]![0]).toMatchObject({ date: '2026-07-22' })
  })
})

describe('NextFueling with a recipe split over two meals (CW-1391)', () => {
  it('shows this meal its own part of the ingredients', async () => {
    const wrapper = await mountSuspended(NextFueling, {
      props: {
        feed: {
          nextWindow: dinner({
            lockedMeal: {
              title: 'Porridge',
              allocation: { ratio: 0.5 },
              ingredients: [{ item: 'oats', quantity: 100, unit: 'g' }]
            }
          })
        }
      }
    })
    expect(text(wrapper)).toContain('50g oats')
  })
})

describe('UpcomingFuelingFeed (CW-1391)', () => {
  it("shows times and days in the athlete's timezone", async () => {
    const browser = process.env.TZ
    process.env.TZ = 'Asia/Tokyo'
    try {
      const wrapper = await mountSuspended(UpcomingFuelingFeed, {
        props: {
          windows: [{ ...dinner(), startTime: '2026-07-21T19:00:00Z', advice: 'Eat' }]
        }
      })
      expect(text(wrapper)).toContain('19:00')
      expect(text(wrapper)).toContain('Jul 21')
    } finally {
      process.env.TZ = browser
    }
  })
})

describe('WindowBlock during a session (CW-1391)', () => {
  it('lists portions that add up to the target of the window', async () => {
    const wrapper = await mountSuspended(WindowBlock, {
      props: {
        type: 'INTRA_WORKOUT',
        title: 'Ride',
        startTime: inMinutes(60),
        endTime: inMinutes(300),
        targetCarbs: 250,
        targetProtein: 0,
        targetFat: 0,
        items: []
      }
    })
    const labels = wrapper.findAll('[role="checkbox"]')
    expect(labels).toHaveLength(9)
    expect(text(wrapper)).toContain('10 g carbs')
  })

  it.each([
    [10, true],
    [0, false]
  ])('names food only where there is some to eat (%s g)', async (targetCarbs, hasFood) => {
    const wrapper = await mountSuspended(WindowBlock, {
      props: {
        type: 'INTRA_WORKOUT',
        title: 'Ride',
        startTime: inMinutes(60),
        endTime: inMinutes(120),
        targetCarbs,
        targetProtein: 0,
        targetFat: 0,
        items: []
      }
    })
    expect(text(wrapper).includes('(10 g carbs)')).toBe(hasFood)
    expect(text(wrapper).includes('A little is enough')).toBe(hasFood)
    expect(text(wrapper)).not.toContain('Water/electrolytes only')
  })
})

describe('DayIntake', () => {
  it('does not show missing entries as zero', async () => {
    const wrapper = await mountSuspended(DayIntake, {
      props: { nutrition: { calories: 0, carbs: 0, carbsGoal: 403, waterMl: 0 }, fuelState: 1 }
    })

    expect(text(wrapper)).toContain('Nothing logged yet')
    expect(text(wrapper)).toContain('403 g planned')
    expect(text(wrapper)).not.toMatch(/\b0 \/ 403/)
  })

  it('shows logged of planned once something is logged', async () => {
    const wrapper = await mountSuspended(DayIntake, {
      props: { nutrition: { calories: 900, carbs: 120, carbsGoal: 403 }, fuelState: 1 }
    })

    expect(text(wrapper)).toContain('120 / 403 g')
    expect(text(wrapper)).toContain('2.0 L planned')
  })
})

describe('FuelingTimeline', () => {
  const window = {
    type: 'DAILY_BASE',
    slotName: 'Dinner',
    startTime: '2020-01-01T19:00:00Z',
    endTime: '2020-01-01T20:00:00Z',
    targetCarbs: 72,
    targetProtein: 20,
    targetFat: 10
  }
  const mount = (record: any) =>
    mountSuspended(FuelingTimeline, {
      props: {
        windows: mapNutritionToTimeline(
          { date: '2020-01-01', fuelingPlan: { windows: [window] }, ...record },
          [],
          { timezone: 'UTC' } as any
        )
      }
    })

  it('shows a planned window by its meal and not as eaten', async () => {
    const wrapper = await mount({})

    expect(text(wrapper)).toContain('Dinner')
    expect(text(wrapper)).toContain('19:00 to 20:00 · Not logged')
    expect(text(wrapper)).toContain('72 g')
    expect(text(wrapper)).not.toMatch(/Synthetic|DAILY_BASE|72 \/ 72/)
  })

  it('marks a window as logged once its food is there', async () => {
    const wrapper = await mount({
      dinner: [{ id: 'a', name: 'Pasta', carbs: 70, logged_at: '2020-01-01T19:10:00Z' }]
    })

    expect(text(wrapper)).toContain('· Logged')
    expect(text(wrapper)).toContain('70 / 72 g')
    expect(text(wrapper)).toContain('Pasta')
  })
})

describe('gels in the hourly script', () => {
  it.each([
    [{}, true],
    [{ lifestyleExclusions: ['NO_REFINED_SUGAR'] }, false]
  ])('with the settings %j names them: %s', async (dietaryConstraints, named) => {
    const wrapper = await mountSuspended(WindowBlock, {
      props: {
        type: 'INTRA_WORKOUT',
        title: 'Ride',
        startTime: inMinutes(60),
        endTime: inMinutes(120),
        targetCarbs: 30,
        targetProtein: 0,
        targetFat: 0,
        targetKcal: 120,
        items: [],
        dietaryConstraints
      }
    })

    expect(/gel/i.test(text(wrapper))).toBe(named)
  })
})
