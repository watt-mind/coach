// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { expect, it, vi } from 'vitest'
import PerformanceScoreRows from '../../../../app/components/performance/PerformanceScoreRows.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) })
  }
})

it('gives a missing score no figure (CW-1428)', async () => {
  const wrapper = await mountSuspended(PerformanceScoreRows, {
    props: {
      rows: [
        { key: 'overall', title: 'Overall', score: 7.5 },
        { key: 'hydration', title: 'Hydration', score: null }
      ]
    }
  })
  const [scored, missing] = wrapper.findAll('li').map((row) => row.text())
  expect(scored).toContain('7.5/10')
  expect(missing).toContain('–')
  expect(missing).not.toContain('/10')
})
