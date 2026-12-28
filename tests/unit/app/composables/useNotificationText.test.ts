// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'
import {
  useAppNotificationText,
  useNotificationText
} from '../../../../app/composables/useNotificationText'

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

const appText = vi.hoisted(() => vi.fn())
mockNuxtImport('useAppTranslate', () => () => ({ t: appText }))

describe('useAppNotificationText', () => {
  it('writes the day of the alert, and keeps the text while the translations are missing', () => {
    const alert =
      'Your estimated fuel stores are very low for "Race" on Friday (2026-02-13). Eat carbohydrates before you start.'
    appText.mockImplementation((_key, { weekday, date }) => `${weekday}, ${date}`)
    expect(useAppNotificationText()(alert)).toBe('Friday, February 13')

    appText.mockImplementation((key) => key)
    expect(useAppNotificationText()(alert)).toBe(alert)
  })
})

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
