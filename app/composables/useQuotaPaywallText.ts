import { useTranslate } from '@tolgee/vue'
import type { QuotaStatus } from '~/types/quotas'
import type { QuotaPaywallOperation } from '~~/shared/quota-paywall'

export type QuotaPaywallQuota = Pick<
  QuotaStatus,
  'used' | 'limit' | 'window' | 'resetsAt' | 'nextTier' | 'nextTierLimit'
>

/** Texts of the upgrade window when an AI operation has used up its allowance. */
export function useQuotaPaywallText() {
  const { t } = useTranslate('quotas')
  const { formatQuotaWindow } = useQuotaWindow()
  const { formatRelative } = useCoachingRelativeTime()

  const quotaDescription = (feature: string, quota?: QuotaPaywallQuota | null) => {
    // A failed lookup on the server comes back with a limit of 0.
    if (!quota?.limit) return t.value('paywall_no_quota', { feature })

    const perDay = quota.window === 'calendar day'
    const window = formatQuotaWindow(perDay ? 'day' : quota.window)
    const usage = { used: quota.used, limit: quota.limit }
    const resetsIn = quota.resetsAt ? formatRelative(quota.resetsAt) : ''

    const sentences = [
      perDay
        ? t.value('paywall_used_today', usage)
        : t.value('paywall_used_window', { ...usage, window })
    ]
    if (perDay) sentences.push(t.value('paywall_resets_midnight'))
    else if (resetsIn) sentences.push(t.value('paywall_resets_at', { time: resetsIn }))
    if (quota.nextTier && quota.nextTierLimit) {
      const tier = quota.nextTier === 'PRO' ? 'Pro' : 'Supporter'
      sentences.push(t.value('paywall_next_tier', { tier, limit: quota.nextTierLimit, window }))
    }
    return sentences.join(' ')
  }

  const quotaBullets = (operation: QuotaPaywallOperation) => [
    t.value('bullet_higher_limits'),
    ...[1, 2]
      .map((index) => `bullet_${operation}_${index}`)
      .map((key) => t.value(key, '', { noWrap: true }))
      .filter(Boolean)
  ]

  return { quotaDescription, quotaBullets }
}
