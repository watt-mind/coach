// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { it, expect, vi } from 'vitest'
import { computed } from 'vue'
import Sleep from '../../../../app/components/fitness/SleepAnalysis.vue'
import GlycogenExplainModal from '../../../../app/components/dashboard/GlycogenExplainModal.vue'
import NextFueling from '../../../../app/components/nutrition/NextFueling.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({
    t: computed(
      () => (key: string, params?: Record<string, unknown>) =>
        params ? `${key} ${JSON.stringify(params)}` : key
    )
  }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

it('shows zero disturbances and zero consistency', async () => {
  const card = await mountSuspended(Sleep, {
    props: {
      sleep: {
        score: {
          sleep_consistency_percentage: 0,
          stage_summary: { disturbance_count: 0 }
        }
      }
    }
  })
  expect(card.text()).toContain('sleep_consistency')
  expect(card.text()).toContain('sleep_disturbances')
})

it('does not present an unrecorded plan as training history', async () => {
  const modal = await mountSuspended(GlycogenExplainModal, {
    props: {
      modelValue: true,
      percentage: 50,
      state: 2,
      advice: '',
      breakdown: {
        midnightBaseline: 80,
        replenishment: { value: 0, actualCarbs: 0, targetCarbs: 300 },
        depletion: [{ title: 'Ride', value: 10, intensity: 0.7, durationMin: 30, projected: true }]
      }
    },
    global: { stubs: { UModal: { template: '<div><slot name="body" /></div>' } } }
  })
  expect(modal.text()).toContain('glycogen_modal_source_plan')
  expect(modal.text()).toContain('glycogen_modal_planned')
  expect(modal.text()).toContain('glycogen_modal_tip_projected')
  expect(modal.text()).not.toContain('glycogen_modal_tip_drained')
})

it('names the daily goal, not logged food, where it caps a window', async () => {
  const start = Date.now() + 3 * 3600_000
  const card = await mountSuspended(NextFueling, {
    props: {
      feed: {
        dateKey: '2026-05-01',
        dailyCarbStatus: { actual: 180, target: 200, reached: false },
        nextWindow: {
          type: 'PRE_WORKOUT',
          startTime: new Date(start).toISOString(),
          endTime: new Date(start + 3600_000).toISOString(),
          targetCarbs: 60,
          unmetCarbs: 60,
          carryoverCredit: 0,
          requiredCarbs: 20
        }
      }
    }
  })
  expect(card.text()).toContain('next_daily_budget {"grams":20}')
  expect(card.text()).not.toContain('next_partly_covered')
})
