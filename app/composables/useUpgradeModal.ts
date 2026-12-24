import type { PricingTier } from '~/utils/pricing'
import type { QuotaPaywallQuota } from '~/composables/useQuotaPaywallText'
import { resolveRecommendedUpgradeTier, type QuotaPaywallOperation } from '~~/shared/quota-paywall'
import type { SubscriptionTier } from '@prisma/client'

interface UpgradeModalOptions {
  title?: string
  feature?: string
  featureTitle?: string
  featureDescription?: string
  bullets?: string[]
  recommendedTier?: PricingTier
  reason?: string
  quotaResetLabel?: string
  operation?: QuotaPaywallOperation
  quota?: QuotaPaywallQuota | null
}

export function useUpgradeModal() {
  const isOpen = useState<boolean>('upgradeModalOpen', () => false)
  const options = useState<UpgradeModalOptions>('upgradeModalOptions', () => ({}))
  const { trackUpgradeView, trackModalOpen, trackModalDismiss } = useAnalytics()
  const userStore = useUserStore()

  function show(opts: UpgradeModalOptions = {}) {
    const subscriptionTier = (userStore.user?.subscriptionTier || 'FREE') as SubscriptionTier
    const resolvedTier = opts.recommendedTier ?? resolveRecommendedUpgradeTier(subscriptionTier)

    options.value = {
      ...opts,
      recommendedTier: resolvedTier
    }
    isOpen.value = true

    const operationTitle = opts.operation
      ?.replace(/_/g, ' ')
      .replace(/\b\w/g, (letter) => letter.toUpperCase())
    const featureName = opts.featureTitle || opts.title || operationTitle || 'Upgrade Plan'
    trackUpgradeView(featureName, opts.reason || 'upsell')
    trackModalOpen('upgrade_modal', featureName)
  }

  function close() {
    trackModalDismiss('upgrade_modal')
    isOpen.value = false
  }

  return {
    isOpen,
    options,
    show,
    close
  }
}
