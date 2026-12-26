// @vitest-environment nuxt
import { computed } from 'vue'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { useSeriesText } from '../../../../app/composables/useSeriesText'
import { loadDateLocale, setDateLanguageSource } from '../../../../app/utils/date-locale'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

describe('the day inside a chart series name', () => {
  beforeAll(async () => {
    await loadDateLocale('ja')
    setDateLanguageSource(() => 'ja')
  })

  it('is written in the interface language', () => {
    const { seriesText } = useSeriesText()

    expect(seriesText('Watts · Mar 3 · Tempo · Anna')).toBe('Watts · 3月3日 · Tempo · Anna')
    expect(seriesText('Mar 3 · Tempo · Anna')).toBe('3月3日 · Tempo · Anna')
    expect(seriesText('Anna · Average Power')).toBe('Anna · Average Power')
  })
})
