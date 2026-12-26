// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'
import { useNotificationText } from '../../../../app/composables/useNotificationText'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const ja: Record<string, string> = (await import('~/i18n/ja/server-errors.json')).default
  const t = (key: string, params: Record<string, string>) =>
    ja[key]!.replace(/\{(\w+)\}/g, (_, name) => params[name]!)
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: { value: t } })
  }
})
mockNuxtImport('useLocalizedDate', () => () => ({
  formatLocalizedDate: (date: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('ja', options).format(new Date(date))
}))

describe('useNotificationText', () => {
  it('writes the low fuel alert and its day in the language of the reader', () => {
    const text = useNotificationText()

    expect(
      text(
        'Your estimated fuel stores are very low for "Race" on Friday (2026-02-13) at 07:00. Eat carbohydrates before you start.'
      )
    ).toBe(
      '2月13日（金曜日） 07:00の「Race」に向けて、推定エネルギー貯蔵量がかなり不足しています。開始前に炭水化物を摂ってください。'
    )
    expect(text('A coach commented on your report.')).toBe('A coach commented on your report.')
  })
})
