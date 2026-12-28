// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { expect, it, vi } from 'vitest'
import IntervalTable from '../../../../app/components/IntervalTable.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = (key: string) => key
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

it('shows the moving time next to the moving pace', async () => {
  const wrapper = await mountSuspended(IntervalTable, {
    props: {
      title: 'Intervals',
      intervals: [
        {
          type: 'STEADY',
          start_time: 0,
          duration: 1950,
          moving_duration: 1800,
          avg_pace: 1000 / 360
        },
        { type: 'WORK', start_time: 2000, duration: 90 }
      ]
    }
  })
  const text = wrapper.text()
  expect(text).toContain('30:00')
  expect(text).not.toContain('32:30')
  expect(text).toContain('1:30')
})
