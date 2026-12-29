// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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

async function mountWith(meals: any[], moved: any[] = [], workouts: any[] = []) {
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
                      },
                      ...moved
                    ]
                  }
                }
              ]
            }
          }
        : { workouts }
    )
  )
  const wrapper = await mountSuspended(WeeklyPlanDashboard, {
    props: { startDate: day, endDate: day },
    shallow: true
  })
  await flushPromises()
  return wrapper
}

const windowsFor = async (meals: any[]) =>
  ((await mountWith(meals)).vm as any).planDays[0].windows.map((w: any) => [w.mealTitle, w.status])

describe('WeeklyPlanDashboard', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(`${day}T06:00:00.000Z`), toFake: ['Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('shows a meal of a removed session beside the window that took over its key', async () => {
    expect(await windowsFor([meal('a', 'removed')])).toEqual([
      ['Meal a', 'planned'],
      ['', 'target']
    ])
  })

  it('counts the portion of a saved meal as planned, not the window target', async () => {
    const vm = (await mountWith([meal('a', 'kept')])).vm as any

    expect(vm.planDays[0].plannedCarbs).toBe(50)
    expect(vm.planDays[0].totalCarbs).toBe(60)
  })

  it('hands the figures of the day to the replacement of a meal', async () => {
    const wrapper = await mountWith([meal('a', 'kept')])
    const vm = wrapper.vm as any

    vm.emitSuggestWindow(day, vm.planDays[0].windows[0])

    expect(wrapper.emitted('suggest-window')![0]![0]).toMatchObject({
      dayTargetCarbs: 60,
      dayPlannedCarbs: 50,
      currentAssignedCarbs: 50
    })
  })

  it('sends the status that the athlete saw with a change', async () => {
    const vm = (await mountWith([{ ...meal('a', 'kept'), status: 'PLANNED' }])).vm as any
    const [window] = vm.planDays[0].windows
    await vm.updateMealStatus(window, 'unlock')

    expect(globalThis.$fetch).toHaveBeenCalledWith('/api/nutrition/plan/meals/a', {
      method: 'PATCH',
      body: { action: 'unlock', mealTitle: 'Meal a', mealStatus: 'PLANNED', mealSavedAt: null }
    })
    expect(window.plannedWorkoutIds).toEqual(['kept'])
  })

  it("shows a meal time on the athlete's clock", async () => {
    // The test session names no time zone, which counts as UTC, whatever the browser's is.
    vi.stubEnv('TZ', 'America/Los_Angeles')
    const vm = (await mountWith([])).vm as any

    expect(vm.formatWindowTime(vm.planDays[0].windows[0])).toBe('16:00')
    vi.unstubAllEnvs()
  })

  it('names Intervals.icu as the source of a synced workout', async () => {
    const labelOf = async (syncStatus: string) => {
      const workout = { id: 'kept', date: day, title: 'Ride', syncStatus }
      const wrapper = await mountWith([], [], [workout])
      useIntegrationStore().integrationStatus = {
        integrations: [{ provider: 'intervals' }]
      } as any
      await flushPromises()
      return (wrapper.vm as any).planDays[0].trainingSourceLabel
    }
    expect(await labelOf('SYNCED')).toContain('Intervals')
    expect(await labelOf('PENDING')).toBe('')
  })

  it('shows the meal of a current session once', async () => {
    expect(await windowsFor([meal('a', 'kept')])).toEqual([['Meal a', 'planned']])
  })

  it('counts a window that was eaten without a meal as done (CW-1633)', async () => {
    const lunch = {
      type: 'DAILY_BASE',
      windowKey: 'DAILY_BASE:lunch',
      startTime: `${day}T12:00:00.000Z`,
      targetCarbs: 80
    }
    const dayWith = async (isCovered: boolean) =>
      ((await mountWith([meal('a', 'kept')], [{ ...lunch, isCovered }])).vm as any).planDays[0]
    expect(await dayWith(true)).toMatchObject({
      missingCount: 0,
      plannableCount: 2,
      plannedCarbs: 50,
      windows: [{ status: 'done' }, { status: 'planned' }]
    })
    expect(await dayWith(false)).toMatchObject({ missingCount: 1 })
  })

  it('does not count a skipped meal as missing', async () => {
    const wrapper = await mountWith([{ ...meal('a', 'kept'), status: 'SKIPPED' }])
    expect((wrapper.vm as any).planDays[0]).toMatchObject({
      missingCount: 0,
      criticalMissingCount: 0
    })
  })

  it('does not list a skipped meal in the summary of the day', async () => {
    const wrapper = await mountWith([{ ...meal('a', 'kept'), status: 'SKIPPED' }])
    expect((wrapper.vm as any).planDays[0].keyMeals).toEqual([])
  })

  it('does not count a window that is over as a gap, nor its day as complete', async () => {
    expect((await mountWith([])).vm).toMatchObject({
      weeklyStats: { daysComplete: 0, daysWithGaps: 1 }
    })
    vi.setSystemTime(new Date(`${day}T20:00:00.000Z`))
    const vm = (await mountWith([])).vm as any
    expect(vm.planDays[0]).toMatchObject({ missingCount: 0, criticalMissingCount: 0 })
    expect(vm.weeklyStats).toMatchObject({ daysComplete: 0, daysWithGaps: 0 })
  })

  it('replaces the saved meal itself, on the day it is planned with', async () => {
    const nextDay = '2026-03-11'
    const late = { ...meal('late', 'night'), date: nextDay, eatingDate: day }
    const wrapper = await mountWith(
      [meal('a', 'kept'), late],
      [
        {
          type: 'PRE_WORKOUT',
          windowKey: 'PRE_WORKOUT#1',
          plannedWorkoutIds: ['night'],
          startTime: `${day}T22:30:00.000Z`,
          targetCarbs: 50,
          planDate: nextDay
        }
      ]
    )
    const { windows } = (wrapper.vm as any).planDays[0]
    expect(windows.map((w: any) => w.planMealId)).toEqual(['a', 'late'])

    ;(wrapper.vm as any).emitSuggestWindow(day, windows[1])
    expect(wrapper.emitted('suggest-window')![0]).toMatchObject([
      { dateKey: nextDay, planMealId: 'late' }
    ])
  })
})
