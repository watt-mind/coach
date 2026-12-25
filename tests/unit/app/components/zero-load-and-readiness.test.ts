// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import FitnessWellnessTable from '../../../../app/components/fitness/FitnessWellnessTable.vue'
import CoachCalendarDayCard from '../../../../app/components/coaching/CoachCalendarDayCard.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => {
    const t = (key: string) => key
    t.value = t
    return { t }
  },
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

describe('a plan with a TSS of 0 on the coaching calendar', () => {
  const loadText = (source: 'planned' | 'completed') => {
    const card = mount(CoachCalendarDayCard, {
      shallow: true,
      props: { athleteId: 'a', date: new Date('2026-03-15'), activities: [] }
    })
    return (card.vm as any).loadText({ source, tss: 0, plannedTss: source === 'planned' ? 0 : 40 })
  }

  it('shows 0 TSS for a recording only', () => {
    expect(loadText('completed')).toBe('0 TSS')
    expect(loadText('planned')).toBe('')
  })
})

describe('a readiness of 0 in the wellness table', () => {
  it('is shown', async () => {
    const table = await mountSuspended(FitnessWellnessTable, {
      props: { wellness: [{ id: 'w', date: '2026-03-15', readiness: 0 }] } as any,
      global: {
        stubs: {
          UTable: {
            props: ['data'],
            template: '<div><slot name="readiness-cell" :row="{ original: data[0] }" /></div>'
          }
        }
      }
    })
    expect(table.text()).toContain('0/10')
  })
})
