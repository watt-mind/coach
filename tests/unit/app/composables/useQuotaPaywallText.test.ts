import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useQuotaPaywallText } from '../../../../app/composables/useQuotaPaywallText'

const texts = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../app/i18n/en/quotas.json'), 'utf8')
)

vi.mock('@tolgee/vue', () => ({
  useTolgee: () => ({ value: { getLanguage: () => 'en' } }),
  useTranslate: () => ({
    t: {
      value: (key: string, params?: any, options?: any) =>
        (texts[key] ?? (options?.noWrap ? '' : key)).replace(
          /\{(\w+)\}/g,
          (_: string, name: string) => String(params?.[name])
        )
    }
  })
}))

const quota = {
  used: 5,
  limit: 5,
  window: '4 hours',
  resetsAt: '2026-07-14T14:30:00.000Z',
  nextTier: 'SUPPORTER' as const,
  nextTierLimit: 50
}

describe('useQuotaPaywallText', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-07-14T12:30:00.000Z') })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('says what was used, when it resets and what the next plan includes', () => {
    expect(useQuotaPaywallText().quotaDescription('Chat', quota)).toBe(
      "You've used 5 of 5 (4 hours). Your allowance resets in about 2 hours. Supporter: 50 per 4 hours."
    )
  })

  it('names midnight for daily allowances and no next plan on the highest one', () => {
    expect(
      useQuotaPaywallText().quotaDescription('Check-in', {
        ...quota,
        window: 'calendar day',
        nextTier: null,
        nextTierLimit: null
      } as any)
    ).toBe("You've used 5 of 5 today. Your allowance resets at midnight.")
  })

  it.each([undefined, { ...quota, limit: 0, window: 'error' }])(
    'works without a known quota',
    (unknown) => {
      expect(useQuotaPaywallText().quotaDescription('Chat', unknown)).toBe(
        "You've reached the Chat limit of your current plan."
      )
    }
  )

  it('leaves out bullets an operation has no texts for', () => {
    const { quotaBullets } = useQuotaPaywallText()
    expect(quotaBullets('workout_analysis')).toHaveLength(3)
    expect(quotaBullets('chat')).toHaveLength(2)
    expect(quotaBullets('goal_review')).toEqual(['Higher limits'])
  })
})
