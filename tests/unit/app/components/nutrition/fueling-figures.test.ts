// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import FuelingTimeline from '../../../../../app/components/nutrition/FuelingTimeline.vue'
import UpcomingFuelingFeed from '../../../../../app/components/nutrition/UpcomingFuelingFeed.vue'
import WeeklyFuelingGrid from '../../../../../app/components/nutrition/WeeklyFuelingGrid.vue'

vi.mock('@tolgee/vue', async (original) => {
  const t = (key: string) => key
  ;(t as any).value = t
  return {
    ...(await original<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

mockNuxtImport('useLocalDay', () => () => ({ day: ref('2026-03-11') }))

describe('fueling figures', () => {
  it('uses the totals of the whole day over those of the windows shown', async () => {
    const wrapper = await mountSuspended(UpcomingFuelingFeed, {
      shallow: true,
      props: {
        windows: [
          {
            dateKey: '2026-03-10',
            type: 'DAILY_BASE',
            startTime: '2026-03-10T16:00:00Z',
            targetCarbs: 57
          }
        ],
        dayTotals: [
          {
            dateKey: '2026-03-10',
            totalCarbs: 228,
            totalProtein: 120,
            plannedCarbs: 90,
            plannedProtein: 40
          }
        ]
      }
    })

    expect((wrapper.vm as any).groupedDays[0]).toMatchObject({
      totalCarbs: 228,
      plannedCarbs: 90
    })
  })

  it("marks the athlete's today in the week grid", async () => {
    const wrapper = await mountSuspended(WeeklyFuelingGrid, {
      shallow: true,
      props: { days: [] }
    })

    expect((wrapper.vm as any).isToday('2026-03-11')).toBe(true)
  })

  it('labels a workout with the fuel state of the day', async () => {
    const wrapper = await mountSuspended(FuelingTimeline, {
      shallow: true,
      props: {
        fuelState: 3,
        windows: [
          {
            type: 'WORKOUT_EVENT',
            startTime: new Date('2026-03-10T09:00:00Z'),
            workouts: [{ id: 'long', intensityFactor: 0.65 }]
          } as any
        ]
      }
    })

    expect(
      wrapper.findComponent({ name: 'NutritionWorkoutEventCard' }).attributes('fuel-state') ??
        wrapper.findComponent({ name: 'NutritionWorkoutEventCard' }).props('fuelState')
    ).toBe(3)
  })
})
