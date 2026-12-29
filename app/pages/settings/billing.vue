<script setup lang="ts">
  import { chartColors } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import { PLAN_LIMITS } from '~/utils/plan-limits'
  import type { SubscriptionStatus, SubscriptionTier } from '@prisma/client'
  import { profileSettingsCardUi } from '~/utils/mobile-surface-ui'

  const { t } = useTranslate('settings')
  const { t: tPricing } = useTranslate('pricing')
  const { formatDate } = useFormat()
  const coachingStore = useCoachingStore()
  const isCoachingMode = computed(() => coachingStore.isCoachingMode)

  type CurrentSubscription = {
    amount: number | null
    currency: string | null
    nextPayment?: number | null
    interval: 'monthly' | 'annual' | null
    status?: string | null
    oldStripeAccount?: boolean
  }

  // What Stripe actually bills. The page previously showed a renewal date with
  // no amount, so athletes had to open the portal to learn what they pay.
  // Client only: the server render has no session cookie to send, and this waits on Stripe
  const { data: currentSubscription, refresh: refreshSubscription } =
    useAsyncData<CurrentSubscription>(
      'billing-current-subscription',
      () =>
        coachingStore.isCoachingMode
          ? Promise.resolve({ amount: null, currency: null, interval: null })
          : ($fetch as any)('/api/stripe/subscription'),
      { lazy: true, server: false }
    )

  type SubscriptionSummary = {
    tier?: SubscriptionTier
    subscriptions?: Array<{
      provider: 'STRIPE' | 'APPLE' | 'GOOGLE'
      status: string
      entitlementEnd?: string | null
      managementUrl?: string | null
    }>
  }

  const { data: subscriptionSummary, refresh: refreshSubscriptionSummary } =
    useAsyncData<SubscriptionSummary | null>(
      'billing-subscription-summary',
      () =>
        coachingStore.isCoachingMode
          ? Promise.resolve(null)
          : ($fetch as any)('/api/subscriptions/me').catch(() => null),
      { lazy: true, server: false }
    )

  const activeStoreSubscription = computed(() => {
    const subs = subscriptionSummary.value?.subscriptions
    if (!Array.isArray(subs)) return null
    return (
      subs.find(
        (item) =>
          (item.provider === 'APPLE' || item.provider === 'GOOGLE') &&
          item.status !== 'EXPIRED' &&
          item.status !== 'REVOKED' &&
          (item.entitlementEnd
            ? new Date(item.entitlementEnd).getTime() > Date.now()
            : item.status === 'ACTIVE')
      ) ?? null
    )
  })

  /** A plan from the old Stripe account has nothing to manage or to look up in the portal. */
  const isOldStripePlan = computed(() => Boolean(currentSubscription.value?.oldStripeAccount))

  /** Also true after a refund that ended the access: Stripe still renews the plan until it is canceled. */
  const hasRunningStripePlan = computed(() =>
    ['active', 'trialing', 'past_due'].includes(currentSubscription.value?.status ?? '')
  )

  const formatMoney = (amount: number, currency: string | null) =>
    new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: (currency || 'usd').toUpperCase()
    }).format(amount)

  /** Only when a discount or a credit makes the next invoice differ from the price of the plan. */
  const nextPayment = computed(() => {
    const { amount, currency, nextPayment } = currentSubscription.value ?? {}
    if (nextPayment == null || nextPayment === amount) return ''
    return formatMoney(nextPayment, currency ?? null)
  })

  function formatSubscriptionAmount(subscription: CurrentSubscription | null): string {
    if (!subscription || subscription.amount == null) return ''
    const formatted = formatMoney(subscription.amount, subscription.currency)
    if (subscription.interval === 'annual') return `${formatted} ${t.value('billing_per_year')}`
    if (subscription.interval === 'monthly') return `${formatted} ${t.value('billing_per_month')}`
    return formatted
  }
  const tr = (key: string, fallback: string, params?: Record<string, any>) =>
    typeof t.value === 'function' ? t.value(key, params) : fallback

  definePageMeta({
    middleware: 'auth'
  })

  useHead(
    computed(() => ({
      title: tr('billing_header', 'Billing & Subscription'),
      meta: [
        {
          name: 'description',
          content: tr('billing_description', 'Manage your subscription and billing information.')
        }
      ]
    }))
  )

  const route = useRoute()
  const userStore = useUserStore()
  const { openCustomerPortal } = useStripe()
  const { trackPurchase } = useAnalytics()
  const purchaseTracked = ref(false)

  const loadingPortal = ref(false)
  const syncing = ref(false)
  const showSuccessMessage = ref(false)
  const showPendingActivationMessage = ref(false)
  const showRefreshMessage = ref(route.query.refresh === 'true')
  const showCanceledMessage = ref(route.query.canceled === 'true')
  const showPlansModal = ref(false)
  const celebrationPlayed = ref(false)
  const prefersReducedMotion = ref(false)

  function maybeTrackPurchase() {
    if (purchaseTracked.value) return
    if (!showSuccessMessage.value) return
    if (userStore.user?.subscriptionStatus !== 'ACTIVE') return
    if (userStore.user?.subscriptionTier === 'FREE') return

    purchaseTracked.value = true
    trackPurchase(
      userStore.user?.stripeSubscriptionId || `tier_${userStore.user?.subscriptionTier}`,
      0,
      'USD',
      userStore.user?.subscriptionTier
    )
  }
  const confettiPieces = ref<
    Array<{
      id: number
      left: number
      driftX: number
      delay: number
      duration: number
      rotation: number
      scale: number
      color: string
    }>
  >([])

  const config = useRuntimeConfig()
  const subscriptionsEnabled = computed(() => config.public.subscriptionsEnabled)
  const welcomeName = computed(() => {
    const name = userStore.user?.name?.trim()
    return name ? name.split(' ')[0] : tr('billing_welcome_fallback_name', 'Athlete')
  })

  // Always refresh user data on mount to ensure latest subscription status.
  // After a successful checkout, also sync with Stripe so the webhook delay
  // doesn't leave the user looking at the upgrade plans.
  onMounted(async () => {
    if (import.meta.client) {
      prefersReducedMotion.value = window.matchMedia('(prefers-reduced-motion: reduce)').matches

      // Handle "Back" button or switching tabs
      window.addEventListener('pageshow', handlePageShow)
      window.addEventListener('focus', handleFocus)
    }

    if (coachingStore.isCoachingMode) return

    const hasSuccessQuery = route.query.success === 'true'
    if (hasSuccessQuery || showRefreshMessage.value) {
      await pollSubscription()
      if (
        userStore.user?.subscriptionStatus === 'ACTIVE' &&
        userStore.user?.subscriptionTier !== 'FREE'
      ) {
        triggerCelebration()
        showSuccessMessage.value = true
        showPendingActivationMessage.value = false
        maybeTrackPurchase()
      } else {
        showSuccessMessage.value = false
        showPendingActivationMessage.value = true
      }
    } else {
      try {
        await $fetch<any, string & {}>('/api/stripe/sync', { method: 'POST' })
      } catch (error) {
        console.warn('Initial billing sync failed:', error)
      }

      await userStore.fetchUser(true)
    }

    // The sync above may have changed which subscription is billed
    await refreshSubscription()
    await refreshSubscriptionSummary()
  })

  onUnmounted(() => {
    if (import.meta.client) {
      window.removeEventListener('pageshow', handlePageShow)
      window.removeEventListener('focus', handleFocus)
    }
  })

  function handlePageShow(event: PageTransitionEvent) {
    // If page is restored from browser cache (bfcache)
    if (event.persisted) {
      handleSync(true)
    }
  }

  function handleFocus() {
    // Refresh data when user switches back to this tab
    if (userStore.user?.subscriptionStatus === 'PAST_DUE') {
      handleSync(true)
    }
  }

  const polling = ref(false)

  usePastDuePolling(
    () => (coachingStore.isCoachingMode ? undefined : userStore.user?.subscriptionStatus),
    async () => {
      if (coachingStore.isCoachingMode) return
      try {
        await $fetch<any, string & {}>('/api/stripe/sync', { method: 'POST' })
        await userStore.fetchUser(true)
      } catch (e) {
        console.warn('Background status sync failed:', e)
      }
    }
  )

  async function pollSubscription(maxAttempts = 5, interval = 3000) {
    const minPollingMs = 1750
    const startedAt = Date.now()
    polling.value = true
    let attempts = 0

    while (attempts < maxAttempts) {
      try {
        // 1. Sync with Stripe
        await $fetch<any, string & {}>('/api/stripe/sync', { method: 'POST' })
        // 2. Fetch updated user store
        await userStore.fetchUser(true)

        // 3. Check if upgraded
        if (
          userStore.user?.subscriptionTier !== 'FREE' &&
          userStore.user?.subscriptionStatus === 'ACTIVE'
        ) {
          const elapsed = Date.now() - startedAt
          if (elapsed < minPollingMs) {
            await new Promise((resolve) => setTimeout(resolve, minPollingMs - elapsed))
          }
          polling.value = false
          maybeTrackPurchase()
          return
        }
      } catch (e) {
        console.warn('Subscription poll attempt failed:', e)
      }

      attempts++
      if (attempts < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, interval))
      }
    }
    const elapsed = Date.now() - startedAt
    if (elapsed < minPollingMs) {
      await new Promise((resolve) => setTimeout(resolve, minPollingMs - elapsed))
    }
    polling.value = false
  }

  // Computed
  const isPremium = computed(() => {
    return (
      userStore.user?.subscriptionTier === 'SUPPORTER' || userStore.user?.subscriptionTier === 'PRO'
    )
  })

  const entitlements = computed(() => userStore.entitlements)

  const yesOrNo = (included?: boolean | null) =>
    t.value(included ? 'billing_feature_yes' : 'billing_feature_no')

  const planContents = computed(() => {
    const plan = entitlements.value
    return [
      {
        label: t.value('billing_entitlements_sync_mode'),
        value: plan?.autoSync
          ? t.value('billing_entitlements_automatic')
          : t.value('billing_entitlements_manual')
      },
      {
        label: t.value('billing_entitlements_analysis'),
        value: plan?.autoAnalysis
          ? t.value('billing_entitlements_always_on')
          : t.value('billing_entitlements_on_demand')
      },
      {
        label: t.value('billing_entitlements_ai_engine'),
        value:
          plan?.aiModel === 'pro'
            ? t.value('billing_feature_deep')
            : t.value('billing_feature_standard')
      },
      {
        label: t.value('automation_weekly_label'),
        value: yesOrNo(plan && plan.tier !== 'FREE')
      },
      {
        label: t.value('automation_proactive_label'),
        value: yesOrNo(plan?.proactivity)
      }
    ]
  })

  const billingTrustSignals = computed(
    () =>
      [
        {
          icon: 'i-ph-shield-check-bold',
          title: t.value('billing_trust_secure_title'),
          description: t.value('billing_trust_secure_desc')
        },
        {
          icon: 'i-ph-arrows-left-right-bold',
          title: t.value('billing_trust_prorated_title'),
          description: t.value('billing_trust_prorated_desc')
        },
        {
          icon: 'i-ph-x-circle-bold',
          title: t.value('billing_trust_cancel_title'),
          description: t.value('billing_trust_cancel_desc')
        }
      ] as const
  )

  const billingComparisonRows = computed(
    () =>
      [
        {
          feature: t.value('billing_compare_row_coaching_feature'),
          free: t.value('billing_compare_row_coaching_free'),
          supporter: t.value('billing_compare_row_coaching_supporter'),
          pro: t.value('billing_compare_row_coaching_pro')
        },
        {
          feature: t.value('billing_compare_row_analysis_feature'),
          free: t.value('billing_compare_row_analysis_free'),
          supporter: t.value('billing_compare_row_analysis_supporter'),
          pro: t.value('billing_compare_row_analysis_pro')
        },
        {
          feature: t.value('automation_weekly_label'),
          free: yesOrNo(false),
          supporter: yesOrNo(true),
          pro: yesOrNo(true)
        },
        {
          feature: t.value('automation_proactive_label'),
          free: yesOrNo(false),
          supporter: yesOrNo(false),
          pro: yesOrNo(true)
        },
        ...(['chat', 'weekly_plan_generation'] as const).map((operation) => ({
          feature: tPricing.value(`limits.${operation}`),
          ...PLAN_LIMITS[operation]
        }))
      ] as const
  )

  const billingFaqs = computed(
    () =>
      [
        {
          question: t.value('billing_faq_cancel_q'),
          answer: t.value('billing_faq_cancel_a')
        },
        {
          question: t.value('billing_faq_downgrade_q'),
          answer: t.value('billing_faq_downgrade_a')
        },
        {
          question: t.value('billing_faq_pro_supporter_q'),
          answer: t.value('billing_faq_pro_supporter_a')
        },
        {
          question: t.value('billing_faq_upgrade_immediate_q'),
          answer: t.value('billing_faq_upgrade_immediate_a')
        }
      ] as const
  )

  // Methods
  function formatStatus(status: SubscriptionStatus | undefined): string {
    if (!status) return t.value('billing_status_none')
    if (status === 'CONTRIBUTOR') return t.value('billing_status_contributor')
    const map: Partial<Record<SubscriptionStatus, string>> = {
      ACTIVE: t.value('billing_status_active'),
      CANCELED: t.value('billing_status_canceled'),
      PAST_DUE: t.value('billing_status_past_due'),
      UNPAID: t.value('billing_status_unpaid')
    }
    return map[status] || status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, ' ')
  }

  function getStatusColor(status: SubscriptionStatus | undefined): string {
    switch (status) {
      case 'ACTIVE':
        return 'success'
      case 'CANCELED':
        return 'warning'
      case 'PAST_DUE':
        return 'warning'
      case 'UNPAID':
        return 'error'
      case 'CONTRIBUTOR':
        return 'primary'
      default:
        return 'neutral'
    }
  }
  function formatTier(tier: SubscriptionTier | undefined): string {
    if (!tier) return t.value('billing_tier_free')
    if (tier === 'PRO') return t.value('billing_tier_pro')
    if (tier === 'SUPPORTER') return t.value('billing_tier_supporter')
    return t.value('billing_tier_free')
  }

  function getTierIcon(tier: SubscriptionTier | undefined): string {
    switch (tier) {
      case 'PRO':
        return 'i-ph-star-bold'
      case 'SUPPORTER':
        return 'i-ph-heart-bold'
      default:
        return 'i-ph-user-bold'
    }
  }

  function getTierDescription(tier: SubscriptionTier | undefined): string {
    switch (tier) {
      case 'PRO':
        return t.value('billing_tier_desc_pro')
      case 'SUPPORTER':
        return t.value('billing_tier_desc_supporter')
      default:
        return t.value('billing_tier_desc_free')
    }
  }

  function formatPeriodEnd(date: string | Date | undefined): string {
    if (!date) return t.value('common_na')
    return formatDate(date, 'MMMM d, yyyy')
  }

  async function handleManageSubscription() {
    loadingPortal.value = true
    await openCustomerPortal(window.location.href)
    loadingPortal.value = false
  }

  async function handleViewInvoices() {
    loadingPortal.value = true
    await openCustomerPortal(window.location.href)
    loadingPortal.value = false
  }

  async function handlePlanChanged() {
    showPlansModal.value = false
    try {
      await $fetch<any, string & {}>('/api/stripe/sync', { method: 'POST' })
    } catch (error) {
      console.warn('Plan change billing sync failed:', error)
    }
    await userStore.fetchUser(true)
    await refreshSubscription()
  }

  async function handleSync(silent = false) {
    if (coachingStore.isCoachingMode) return
    const wasActivePaid =
      userStore.user?.subscriptionStatus === 'ACTIVE' && userStore.user?.subscriptionTier !== 'FREE'
    if (!silent) syncing.value = true
    try {
      await $fetch<any, string & {}>('/api/stripe/sync', { method: 'POST' })
      await userStore.fetchUser(true)
      await refreshSubscription()

      if (
        userStore.user?.subscriptionStatus === 'ACTIVE' &&
        userStore.user?.subscriptionTier !== 'FREE'
      ) {
        const wasPendingActivation = showPendingActivationMessage.value
        showPendingActivationMessage.value = false
        if ((!wasActivePaid || wasPendingActivation) && !showSuccessMessage.value) {
          showSuccessMessage.value = true
          triggerCelebration()
          maybeTrackPurchase()
        }
      }

      if (!silent) {
        const toast = useToast()
        toast.add({
          title: t.value('billing_sync_success_title'),
          description: t.value('billing_sync_success_desc'),
          color: 'success'
        })
      }
    } catch (e) {
      if (!silent) {
        const toast = useToast()
        toast.add({
          title: t.value('billing_sync_failed_title'),
          description: t.value('billing_sync_failed_desc'),
          color: 'error'
        })
      }
    } finally {
      if (!silent) syncing.value = false
    }
  }

  function dismissSuccessMessage() {
    showSuccessMessage.value = false
    showPendingActivationMessage.value = false
    confettiPieces.value = []
  }

  function triggerCelebration() {
    if (prefersReducedMotion.value) return
    celebrationPlayed.value = true

    const colors = [
      chartColors.blue,
      chartColors.green,
      chartColors.amber,
      chartColors.red,
      chartColors.purple,
      chartColors.cyan
    ]
    confettiPieces.value = Array.from({ length: 42 }, (_, index) => ({
      id: index,
      left: index % 2 === 0 ? Math.random() * 26 : 74 + Math.random() * 26,
      driftX: index % 2 === 0 ? 32 + Math.random() * 54 : -32 - Math.random() * 54,
      delay: Math.random() * 160,
      duration: 2200 + Math.random() * 300,
      rotation: Math.random() * 720 - 360,
      scale: 0.9 + Math.random() * 0.7,
      color: colors[index % colors.length] as string
    }))

    if (navigator.vibrate) {
      navigator.vibrate(35)
    }

    setTimeout(() => {
      confettiPieces.value = []
    }, 2700)
  }
</script>

<template>
  <div class="space-y-6">
    <header>
      <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
        {{ t('billing_header') }}
      </h1>
      <p class="text-sm text-muted">
        {{ t('billing_description') }}
      </p>
    </header>

    <UAlert
      v-if="isCoachingMode"
      data-testid="billing-coaching-mode-note"
      color="info"
      variant="soft"
      icon="i-ph-info-bold"
      :title="t('billing_coaching_mode_title')"
      :description="t('billing_coaching_mode_desc')"
    />

    <template v-else>
      <!-- Success/Canceled Alerts -->
      <div class="space-y-4">
        <UAlert
          v-if="userStore.user?.subscriptionStatus === 'PAST_DUE'"
          :title="t('billing_past_due_title')"
          icon="i-ph-warning-bold"
          color="error"
          variant="subtle"
          class="animate-pulse-subtle"
          :ui="{
            title: 'text-error font-semibold',
            description: 'text-error'
          }"
        >
          <template #description>
            {{ t('billing_past_due_desc') }}
          </template>
          <template #actions>
            <UButton
              color="error"
              variant="solid"
              size="sm"
              :loading="loadingPortal"
              @click="
                () => {
                  void handleManageSubscription()
                }
              "
            >
              {{ t('billing_past_due_action') }}
            </UButton>
          </template>
        </UAlert>

        <UCard
          v-if="showSuccessMessage"
          :ui="profileSettingsCardUi"
          class="relative overflow-hidden"
        >
          <div class="absolute inset-0 pointer-events-none">
            <div
              v-for="piece in confettiPieces"
              :key="piece.id"
              class="success-confetti-piece"
              :style="{
                left: `${piece.left}%`,
                '--drift-x': `${piece.driftX}px`,
                '--delay': `${piece.delay}ms`,
                '--duration': `${piece.duration}ms`,
                '--rotation': `${piece.rotation}deg`,
                '--scale': piece.scale,
                '--color': piece.color
              }"
            />
          </div>

          <div class="relative z-10 space-y-5">
            <div class="flex items-start justify-between gap-3">
              <div class="space-y-2">
                <UBadge color="success" variant="soft" size="sm">{{
                  t('billing_success_badge')
                }}</UBadge>
                <h2 class="text-base font-semibold text-highlighted">
                  {{ t('billing_success_title', { name: welcomeName }) }}
                </h2>
                <p class="text-sm text-toned">
                  {{ t('billing_success_desc') }}
                </p>
              </div>
              <UButton
                color="neutral"
                variant="ghost"
                icon="i-ph-x-bold"
                :aria-label="t('billing_dismiss')"
                @click="
                  () => {
                    void dismissSuccessMessage()
                  }
                "
              />
            </div>

            <div
              class="grid gap-2"
              :class="entitlements?.proactivity ? 'sm:grid-cols-3' : 'sm:grid-cols-2'"
            >
              <div class="rounded-lg bg-muted p-3">
                <div class="text-xs text-success">
                  {{ t('billing_success_card_automations') }}
                </div>
                <div class="text-sm font-semibold">
                  {{ t('billing_success_card_automations_desc') }}
                </div>
              </div>
              <div v-if="entitlements?.aiModel === 'pro'" class="rounded-lg bg-muted p-3">
                <div class="text-xs text-success">
                  {{ t('billing_success_card_models') }}
                </div>
                <div class="text-sm font-semibold">
                  {{ t('billing_success_card_models_desc') }}
                </div>
              </div>
              <div v-if="entitlements?.proactivity" class="rounded-lg bg-muted p-3">
                <div class="text-xs text-success">
                  {{ t('automation_proactive_label') }}
                </div>
                <div class="text-sm font-semibold">
                  {{ t('billing_success_card_alerts_desc') }}
                </div>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-3">
              <UButton
                to="/settings/ai?success=true"
                color="primary"
                icon="i-ph-sparkle-bold"
                trailing-icon="i-ph-arrow-right-bold"
              >
                {{ t('billing_success_open_ai_settings') }}
              </UButton>
              <UButton
                color="neutral"
                variant="ghost"
                @click="
                  () => {
                    void dismissSuccessMessage()
                  }
                "
              >
                {{ t('billing_dismiss') }}
              </UButton>
            </div>

            <div class="space-y-2">
              <div class="text-xs text-muted">
                {{ t('billing_quick_start_title') }}
              </div>
              <div class="space-y-1 text-sm">
                <div class="flex items-center gap-2">
                  <UIcon name="i-ph-check-circle-bold" class="h-4 w-4 text-success" />
                  <span>{{ t('billing_quick_start_item_1') }}</span>
                </div>
                <div class="flex items-center gap-2 text-toned">
                  <UIcon name="i-ph-database-bold" class="h-4 w-4" />
                  <span>{{ t('billing_quick_start_item_2') }}</span>
                </div>
                <div class="flex items-center gap-2 text-toned">
                  <UIcon name="i-ph-sparkle-bold" class="h-4 w-4" />
                  <span>{{ t('billing_quick_start_item_3') }}</span>
                </div>
              </div>
            </div>
          </div>
        </UCard>

        <UAlert
          v-if="polling"
          data-testid="billing-verifying-alert"
          :title="t('billing_verifying_title')"
          color="info"
          variant="soft"
          :description="t('billing_verifying_desc')"
        >
          <template #icon>
            <UIcon name="i-ph-circle-notch-bold" class="w-5 h-5 animate-spin" />
          </template>
        </UAlert>

        <UAlert
          v-if="showPendingActivationMessage && !isPremium && !polling"
          :title="tr('billing_activation_pending_title', 'Subscription Activation Pending')"
          icon="i-ph-clock-bold"
          color="warning"
          variant="soft"
          :close="{ color: 'warning', variant: 'link' }"
          :description="
            tr(
              'billing_activation_pending_desc',
              'Your checkout was received, but account activation is taking a moment. If your tier has not updated yet, click Sync to refresh status.'
            )
          "
          @update:open="dismissSuccessMessage"
        >
          <template #actions>
            <UButton
              color="warning"
              variant="solid"
              size="sm"
              :loading="syncing"
              @click="() => handleSync(false)"
            >
              {{ t('billing_button_sync') }}
            </UButton>
          </template>
        </UAlert>

        <UAlert
          v-if="showCanceledMessage"
          :title="t('billing_checkout_canceled_title')"
          icon="i-ph-info-bold"
          color="info"
          variant="soft"
          :close="{ color: 'info', variant: 'link' }"
          :description="t('billing_checkout_canceled_desc')"
          @update:open="showCanceledMessage = false"
        />
      </div>

      <!-- Main Content Wrapper -->
      <div class="flex flex-col lg:flex-col gap-8">
        <!-- 2. Subscription Management (Active Sub + Entitlements) -->
        <!-- Show FIRST on mobile, SECOND on desktop (if not premium) -->
        <div
          v-if="!polling"
          class="grid grid-cols-1 lg:grid-cols-3 gap-6"
          :class="{ 'order-2 lg:order-2': !isPremium, 'order-1': isPremium }"
        >
          <!-- Detailed Status Card -->
          <UCard class="lg:col-span-2" :ui="{ ...profileSettingsCardUi, body: 'p-4 sm:p-5' }">
            <div class="space-y-6">
              <UAlert
                v-if="activeStoreSubscription"
                data-testid="store-subscription-note"
                icon="i-ph-info-bold"
                color="info"
                variant="soft"
                :title="t('billing_store_plan_title')"
                :description="
                  activeStoreSubscription.provider === 'APPLE'
                    ? t('billing_store_plan_desc_apple')
                    : t('billing_store_plan_desc_google')
                "
              >
                <template v-if="activeStoreSubscription.managementUrl" #actions>
                  <UButton
                    :to="activeStoreSubscription.managementUrl"
                    target="_blank"
                    external
                    color="info"
                    variant="outline"
                    size="sm"
                  >
                    {{ t('billing_store_manage_button') }}
                  </UButton>
                </template>
              </UAlert>
              <UAlert
                v-if="isOldStripePlan"
                data-testid="old-stripe-plan-note"
                icon="i-ph-info-bold"
                color="info"
                variant="soft"
                :title="t('billing_old_account_title')"
                :description="t('billing_old_account_desc')"
              />
              <div>
                <div class="flex flex-wrap items-center gap-2">
                  <h2 class="text-xl font-semibold text-highlighted">
                    {{
                      t('billing_plan_name', { tier: formatTier(userStore.user?.subscriptionTier) })
                    }}
                  </h2>
                  <UBadge
                    v-if="
                      userStore.user?.subscriptionStatus &&
                      userStore.user.subscriptionStatus !== 'NONE'
                    "
                    :color="getStatusColor(userStore.user?.subscriptionStatus) as any"
                    variant="subtle"
                  >
                    {{ formatStatus(userStore.user?.subscriptionStatus) }}
                  </UBadge>
                  <UTooltip
                    v-if="userStore.user?.pendingSubscriptionTier"
                    :text="t('billing_pending_change_tooltip')"
                  >
                    <UIcon
                      name="i-ph-info-bold"
                      class="w-4 h-4 text-dimmed"
                      tabindex="0"
                      role="img"
                      aria-hidden="false"
                      :aria-label="t('billing_pending_change_tooltip')"
                    />
                  </UTooltip>
                </div>
                <p class="mt-1 text-sm text-muted">
                  {{ getTierDescription(userStore.user?.subscriptionTier) }}
                </p>
                <!-- Pending Change Indicator -->
                <div
                  v-if="userStore.user?.pendingSubscriptionTier"
                  class="mt-2 inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-muted text-xs font-semibold text-primary"
                >
                  <UIcon name="i-ph-circle-notch-bold" class="w-3 h-3 animate-spin-slow" />
                  {{
                    t('billing_scheduled_switch_to', {
                      tier: formatTier(userStore.user?.pendingSubscriptionTier)
                    })
                  }}
                </div>
              </div>

              <dl
                v-if="
                  (hasRunningStripePlan && currentSubscription?.amount != null) ||
                  userStore.user?.subscriptionPeriodEnd ||
                  userStore.user?.stripeCustomerId
                "
                class="grid grid-cols-1 gap-6 border-t border-default pt-4 sm:grid-cols-2"
              >
                <div v-if="hasRunningStripePlan && currentSubscription?.amount != null">
                  <dt class="text-xs font-medium text-muted">
                    {{ t('billing_amount') }}
                  </dt>
                  <dd class="mt-1 text-sm font-medium text-highlighted">
                    {{ formatSubscriptionAmount(currentSubscription) }}
                  </dd>
                  <dd v-if="nextPayment" class="mt-0.5 text-xs text-muted">
                    {{ t('billing_next_payment', { amount: nextPayment }) }}
                  </dd>
                </div>
                <div v-if="userStore.user?.subscriptionPeriodEnd">
                  <dt class="text-xs font-medium text-muted">
                    {{
                      userStore.user?.subscriptionStatus === 'CANCELED' ||
                      userStore.user?.pendingSubscriptionTier
                        ? t('billing_access_expires')
                        : t('billing_period_end')
                    }}
                  </dt>
                  <dd class="mt-1 text-sm font-medium text-highlighted">
                    {{ formatPeriodEnd(userStore.user.subscriptionPeriodEnd) }}
                  </dd>
                </div>
                <div v-if="userStore.user?.stripeCustomerId">
                  <dt class="text-xs font-medium text-muted">
                    {{ t('billing_customer_id') }}
                  </dt>
                  <dd class="mt-1 text-xs font-mono text-muted">
                    {{ userStore.user.stripeCustomerId }}
                  </dd>
                </div>
              </dl>
            </div>

            <template #footer>
              <div class="space-y-3">
                <div class="flex flex-wrap gap-3">
                  <UButton
                    v-if="
                      userStore.user?.stripeCustomerId &&
                      (userStore.user?.subscriptionTier !== 'FREE' || hasRunningStripePlan) &&
                      !isOldStripePlan &&
                      !activeStoreSubscription
                    "
                    color="primary"
                    variant="solid"
                    :loading="loadingPortal"
                    @click="
                      () => {
                        void handleManageSubscription()
                      }
                    "
                  >
                    <UIcon name="i-ph-gear-six-bold" class="w-4 h-4" />
                    {{ t('billing_button_portal_manage') }}
                  </UButton>

                  <!-- New Change Plan Button for Premium Users -->
                  <UButton
                    v-if="
                      isPremium &&
                      userStore.user?.subscriptionStatus !== 'CONTRIBUTOR' &&
                      !activeStoreSubscription
                    "
                    color="neutral"
                    variant="outline"
                    @click="
                      () => {
                        showPlansModal = true
                      }
                    "
                  >
                    <UIcon name="i-ph-repeat-bold" class="w-4 h-4" />
                    {{ t('billing_button_change_plan') }}
                  </UButton>

                  <UButton
                    v-if="
                      userStore.user?.stripeCustomerId &&
                      !isOldStripePlan &&
                      !activeStoreSubscription
                    "
                    color="neutral"
                    variant="outline"
                    :loading="loadingPortal"
                    @click="
                      () => {
                        void handleViewInvoices()
                      }
                    "
                  >
                    <UIcon name="i-ph-file-text-bold" class="w-4 h-4" />
                    {{ t('billing_button_invoices') }}
                  </UButton>

                  <UButton
                    color="neutral"
                    variant="ghost"
                    :loading="syncing"
                    @click="
                      () => {
                        void handleSync()
                      }
                    "
                  >
                    <UIcon name="i-ph-arrows-clockwise-bold" class="w-4 h-4" />
                    {{ t('billing_button_sync') }}
                  </UButton>

                  <p
                    v-if="userStore.user?.subscriptionTier === 'FREE'"
                    class="text-xs text-muted mt-2 w-full"
                  >
                    {{ t('billing_subscribe_hint') }}
                  </p>
                </div>

                <div
                  v-if="userStore.user?.stripeCustomerId && !isOldStripePlan"
                  class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted"
                >
                  <span>{{ t('billing_portal_hint') }}</span>
                  <UButton
                    color="primary"
                    variant="link"
                    class="px-0"
                    :loading="loadingPortal"
                    @click="
                      () => {
                        void handleManageSubscription()
                      }
                    "
                  >
                    {{ t('billing_button_portal') }}
                  </UButton>
                </div>
              </div>
            </template>
          </UCard>

          <!-- Entitlements Summary -->
          <UCard :ui="{ ...profileSettingsCardUi, body: 'p-4 sm:p-5' }">
            <template #header>
              <h2 class="text-base font-semibold text-highlighted">
                {{ t('billing_entitlements_title') }}
              </h2>
            </template>

            <dl class="divide-y divide-default">
              <div
                v-for="row in planContents"
                :key="row.label"
                class="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0"
              >
                <dt class="text-sm">{{ row.label }}</dt>
                <dd class="text-right text-sm font-medium text-highlighted">
                  {{ row.value }}
                </dd>
              </div>
            </dl>
          </UCard>
        </div>

        <!-- 1. Pricing & Comparison -->
        <!-- Show ONLY if NOT premium (or in modal) -->
        <div
          v-if="
            !isPremium &&
            !showSuccessMessage &&
            !polling &&
            userStore.user?.subscriptionStatus !== 'CONTRIBUTOR'
          "
          class="space-y-4 order-1"
        >
          <div class="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1">
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('billing_plans_title') }}
            </h2>
            <p
              v-if="userStore.user?.subscriptionTier !== 'PRO'"
              class="text-sm text-primary font-medium"
            >
              {{ t('billing_button_upgrade') }}
            </p>
          </div>

          <div class="pb-6 sm:pb-8">
            <SettingsBillingPlans
              conversion-goal="pro"
              @close="showPlansModal = false"
              @changed="handlePlanChanged"
            />
          </div>

          <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div
              v-for="item in billingTrustSignals"
              :key="item.title"
              class="rounded-lg border border-default p-4 bg-default"
            >
              <div class="flex items-start gap-3">
                <UIcon :name="item.icon" class="w-5 h-5 text-primary mt-0.5" />
                <div>
                  <div class="text-sm font-semibold">{{ item.title }}</div>
                  <p class="text-xs text-toned mt-1">{{ item.description }}</p>
                </div>
              </div>
            </div>
          </div>

          <details class="billing-details rounded-lg border border-default">
            <summary
              class="billing-summary cursor-pointer list-none px-4 py-3 text-sm font-semibold flex items-center justify-between"
            >
              {{ t('billing_compare_header') }}
              <UIcon name="i-ph-caret-down-bold" class="billing-chevron w-4 h-4 text-muted" />
            </summary>
            <div class="billing-details-content">
              <div class="billing-details-inner px-4 pb-4 overflow-x-auto">
                <table class="w-full text-sm">
                  <thead>
                    <tr class="text-left border-b border-default">
                      <th class="py-2 font-semibold">{{ t('billing_compare_feature') }}</th>
                      <th class="py-2 font-semibold">{{ t('billing_tier_free') }}</th>
                      <th class="py-2 font-semibold">{{ t('billing_tier_supporter') }}</th>
                      <th class="py-2 font-semibold text-primary">{{ t('billing_tier_pro') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="row in billingComparisonRows"
                      :key="row.feature"
                      class="border-b border-default"
                    >
                      <td class="py-2 font-medium">{{ row.feature }}</td>
                      <td class="py-2 text-toned">{{ row.free }}</td>
                      <td class="py-2 text-toned">{{ row.supporter }}</td>
                      <td class="py-2 text-primary font-medium">{{ row.pro }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </details>

          <UCard :ui="{ ...profileSettingsCardUi, body: 'p-4 sm:p-5' }">
            <template #header>
              <h3 class="text-sm font-semibold text-highlighted">{{ t('billing_faq_header') }}</h3>
            </template>
            <div class="divide-y divide-default">
              <details
                v-for="item in billingFaqs"
                :key="item.question"
                class="billing-faq-item py-3"
              >
                <summary
                  class="billing-summary cursor-pointer list-none text-sm font-medium flex items-center justify-between gap-2"
                >
                  <span>{{ item.question }}</span>
                  <UIcon
                    name="i-ph-caret-down-bold"
                    class="billing-chevron w-4 h-4 text-muted shrink-0"
                  />
                </summary>
                <div class="billing-faq-content">
                  <p class="mt-2 text-sm text-toned">{{ item.answer }}</p>
                </div>
              </details>
            </div>
          </UCard>

          <!-- Maintenance Message when Subscriptions are Disabled -->
          <div v-if="!subscriptionsEnabled" class="mt-4">
            <UAlert
              icon="i-ph-info-bold"
              color="info"
              variant="soft"
              :title="t('billing_unavailable_title')"
              :description="t('billing_unavailable_desc')"
            />
          </div>
        </div>
      </div>

      <!-- Change Plan Modal -->
      <UModal
        v-model:open="showPlansModal"
        :ui="{ content: 'sm:max-w-6xl' }"
        :title="t('billing_modal_change_title')"
      >
        <template #body>
          <SettingsBillingPlans
            conversion-goal="pro"
            @close="showPlansModal = false"
            @changed="handlePlanChanged"
          />

          <UAlert
            v-if="!subscriptionsEnabled"
            class="mt-6"
            icon="i-ph-info-bold"
            color="info"
            variant="soft"
            :title="t('billing_unavailable_title')"
            :description="t('billing_unavailable_modal_desc')"
          />
        </template>
      </UModal>
    </template>
  </div>
</template>

<style scoped>
  .success-confetti-piece {
    --drift-x: 0px;
    --delay: 0ms;
    --duration: 1400ms;
    --rotation: 0deg;
    --scale: 1;
    --color: var(--color-data-blue);
    position: absolute;
    bottom: -1rem;
    width: 0.52rem;
    height: 0.94rem;
    border-radius: 9999px;
    background: var(--color);
    opacity: 0;
    animation: billing-success-confetti var(--duration) ease-out var(--delay) forwards;
  }

  @keyframes billing-success-confetti {
    0% {
      transform: translateY(0) rotate(0deg) scale(0.85);
      opacity: 0;
    }
    12% {
      opacity: 1;
    }
    100% {
      transform: translate3d(var(--drift-x), -220px, 0) rotate(var(--rotation)) scale(var(--scale));
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .success-confetti-piece {
      animation: none;
    }

    .billing-details-content,
    .billing-faq-content,
    .billing-chevron,
    .billing-summary {
      transition: none !important;
    }
  }

  .billing-summary {
    transition: color 180ms ease;
  }

  .billing-summary:hover {
    color: var(--ui-info);
  }

  .billing-details-content,
  .billing-faq-content {
    display: grid;
    grid-template-rows: 0fr;
    opacity: 0.6;
    transition:
      grid-template-rows 220ms ease,
      opacity 200ms ease;
  }

  .billing-details[open] .billing-details-content,
  .billing-faq-item[open] .billing-faq-content {
    grid-template-rows: 1fr;
    opacity: 1;
  }

  .billing-details-inner,
  .billing-faq-content > p {
    overflow: hidden;
  }

  .billing-chevron {
    transition: transform 200ms ease;
  }

  .billing-details[open] .billing-chevron,
  .billing-faq-item[open] .billing-chevron {
    transform: rotate(180deg);
  }

  @keyframes pulse-subtle {
    0%,
    100% {
      opacity: 1;
      transform: scale(1);
    }
    50% {
      opacity: 0.92;
      transform: scale(0.995);
    }
  }

  .animate-pulse-subtle {
    animation: pulse-subtle 3s cubic-bezier(0.4, 0, 0.6, 1) infinite;
  }

  .animate-spin-slow {
    animation: spin 3s linear infinite;
  }
</style>
