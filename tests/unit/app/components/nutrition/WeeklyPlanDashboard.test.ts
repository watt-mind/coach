// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import WeeklyPlanDashboard from '../../../../../app/components/nutrition/WeeklyPlanDashboard.vue'

// Templates call t(key); the script calls t.value(key).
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

const day = '2026-03-10'
const meal = (id: string, sessionId: string) => ({
  id,
  date: day,
  windowType: 'PRE_WORKOUT#1',
  scheduledAt: `${day}T08:00:00.000Z`,
  targetJson: { plannedWorkoutIds: [sessionId] },
  mealJson: { title: `Meal ${id}`, totals: { carbs: 50 } }
})

async function windowsFor(meals: any[]) {
  vi.stubGlobal(
    '$fetch',
    vi.fn(async (url: string) =>
      url === '/api/nutrition/plan'
        ? {
            meals,
            summaryJson: {
              days: [
                {
                  date: day,
                  fuelingPlan: {
                    windows: [
                      {
                        type: 'PRE_WORKOUT',
                        windowKey: 'PRE_WORKOUT#1',
                        plannedWorkoutIds: ['kept'],
                        startTime: `${day}T16:00:00.000Z`,
                        targetCarbs: 60
                      }
                    ]
                  }
                }
              ]
            }
          }
        : { workouts: [] }
    )
  )
  const wrapper = await mountSuspended(WeeklyPlanDashboard, {
    props: { startDate: day, endDate: day },
    shallow: true
  })
  await flushPromises()
  return (wrapper.vm as any).planDays[0].windows.map((w: any) => [w.mealTitle, w.status])
}

describe('WeeklyPlanDashboard', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('shows a meal of a removed session beside the window that took over its key', async () => {
    expect(await windowsFor([meal('a', 'removed')])).toEqual([
      ['Meal a', 'planned'],
      ['', 'target']
    ])
  })

  it('shows the meal of a current session once', async () => {
    expect(await windowsFor([meal('a', 'kept')])).toEqual([['Meal a', 'planned']])
  })
})
