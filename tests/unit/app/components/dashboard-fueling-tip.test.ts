// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { expect, it, vi } from 'vitest'
import NutritionFuelingCard from '../../../../app/components/dashboard/NutritionFuelingCard.vue'

const { addToast } = vi.hoisted(() => ({ addToast: vi.fn() }))
mockNuxtImport('useToast', () => () => ({ add: addToast }))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

const card = (minutes: number, absorptionType: string) =>
  mountSuspended(NutritionFuelingCard, {
    shallow: true,
    props: {
      nutrition: { state: 3 },
      nutritionDate: '2026-05-01',
      activeFeed: {
        nextWindow: {
          type: 'PRE_WORKOUT',
          startTime: new Date(Date.now() + minutes * 60_000).toISOString(),
          targetCarbs: 100
        },
        suggestedIntake: { carbs: 80, absorptionType }
      }
    }
  })

it('keeps the timing and kind of an upcoming portion', async () => {
  const later = (await card(180, 'DENSE')).vm as any
  expect(later.coachTip).toBe('nutrition_fueling_tip_window_upcoming next_kind_full')
  const soon = (await card(20, 'RAPID')).vm as any
  expect(soon.coachTip).toBe('nutrition_fueling_tip_window_upcoming next_kind_quick')
})

it('says that a locked plan was kept', async () => {
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ success: true, skipped: true }))
  const vm = (await card(180, 'DENSE')).vm as any
  await vm.handleGenerate()
  expect(addToast).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ title: 'nutrition_fueling_locked_title', color: 'warning' })
  )
  vi.unstubAllGlobals()
})
