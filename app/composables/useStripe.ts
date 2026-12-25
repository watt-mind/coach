import { useTranslate } from '@tolgee/vue'
import type { PlanChangePreview } from '~~/shared/plan-change-preview'

export function useStripe() {
  const toast = useToast()
  const { t } = useTranslate('settings')
  const { errorText } = useServerMessage()
  const fetchAny = useFetch as any

  /** Prefer the server's reason (e.g. store-subscriber 409) over ofetch's generic status text. */
  function stripeFetchErrorMessage(
    error: { message?: string } | null | undefined,
    fallback: string
  ) {
    return errorText(error) || fallback
  }

  /**
   * Create a checkout session and redirect to Stripe
   */
  async function createCheckoutSession(
    priceId: string,
    options?: {
      successUrl?: string
      cancelUrl?: string
    }
  ) {
    try {
      const { data, error } = await fetchAny('/api/stripe/checkout-session', {
        method: 'POST',
        body: {
          priceId,
          successUrl: options?.successUrl,
          cancelUrl: options?.cancelUrl
        }
      })

      if (error.value) {
        throw new Error(
          stripeFetchErrorMessage(error.value, t.value('stripe_checkout_failed_desc'))
        )
      }

      if (data.value?.url) {
        // Redirect to Stripe Checkout
        window.location.href = data.value.url
      } else {
        throw new Error(t.value('stripe_checkout_failed_desc'))
      }
    } catch (err: any) {
      console.error('Checkout error:', err)
      toast.add({
        title: t.value('stripe_checkout_failed'),
        description: err.message || t.value('stripe_checkout_failed_desc'),
        color: 'error'
      })
    }
  }

  /**
   * Open Stripe Customer Portal
   */
  async function openCustomerPortal(returnUrl?: string) {
    try {
      const { data, error } = await fetchAny('/api/stripe/portal-session', {
        method: 'POST',
        body: {
          returnUrl
        }
      })

      if (error.value?.data?.data?.code === 'OLD_STRIPE_ACCOUNT') {
        toast.add({
          title: t.value('billing_old_account_title'),
          description: t.value('billing_old_account_desc'),
          color: 'info'
        })
        return
      }
      if (error.value) {
        throw new Error(stripeFetchErrorMessage(error.value, t.value('stripe_portal_failed_desc')))
      }

      if (data.value?.url) {
        // Redirect to Stripe Customer Portal
        window.location.href = data.value.url
      } else {
        throw new Error(t.value('stripe_portal_failed_desc'))
      }
    } catch (err: any) {
      console.error('Portal error:', err)
      toast.add({
        title: t.value('stripe_portal_failed'),
        description: err.message || t.value('stripe_portal_failed_desc'),
        color: 'error'
      })
    }
  }

  /** What a plan change costs now; null when Stripe can't tell in time. */
  async function previewPlanChange(priceId: string): Promise<PlanChangePreview | null> {
    return await ($fetch as any)('/api/stripe/change-plan-preview', {
      query: { priceId },
      timeout: 5_000,
      retry: 0
    }).catch(() => null)
  }

  /**
   * Change the plan of a running subscription. `chargeNowConfirmed` says that the athlete confirmed
   * a text about a charge now; without it the server refuses a change that would charge.
   */
  async function changePlan(
    priceId: string,
    direction: 'upgrade' | 'downgrade' = 'upgrade',
    chargeNowConfirmed = false,
    preview?: PlanChangePreview | null
  ) {
    try {
      const { data, error } = await fetchAny('/api/stripe/change-plan', {
        method: 'POST',
        body: {
          priceId,
          direction,
          chargeNowConfirmed,
          prorationDate: preview?.prorationDate,
          currentPriceId: preview?.currentPriceId
        }
      })

      const refusal = error.value?.data?.data?.code
      if (refusal === 'CHARGE_NOT_CONFIRMED' || refusal === 'AMOUNT_OUTDATED') {
        toast.add({
          title: t.value('billing_charge_unconfirmed_title'),
          description: t.value(
            refusal === 'AMOUNT_OUTDATED'
              ? 'billing_amount_outdated_desc'
              : 'billing_charge_unconfirmed_desc'
          ),
          color: 'warning'
        })
        return false
      }
      if (error.value) {
        throw new Error(stripeFetchErrorMessage(error.value, t.value('stripe_change_failed_desc')))
      }

      if (data.value?.status === 'requires_action') {
        toast.add({
          title: t.value('stripe_payment_open'),
          description: t.value('stripe_payment_open_desc'),
          color: 'info'
        })

        // Short delay to let the user read the message before the page changes
        await new Promise((resolve) => setTimeout(resolve, 2000))

        window.location.href = data.value.paymentUrl
        return false // Return false because it's not "finished" yet
      }

      if (data.value?.status === 'renewal_required') {
        toast.add({
          title: t.value('billing_renew_first_title'),
          description: t.value('billing_renew_first_desc'),
          color: 'info'
        })
        await new Promise((resolve) => setTimeout(resolve, 2000))
        await openCustomerPortal(window.location.href)
        return false
      }

      if (data.value?.status === 'payment_failed') {
        toast.add({
          title: t.value('stripe_declined'),
          description: data.value.message || t.value('stripe_declined_desc'),
          color: 'error'
        })
        return false
      }

      if (data.value?.status === 'checkout_required') {
        toast.add({
          title: t.value('stripe_refreshed'),
          description: t.value('stripe_refreshed_desc'),
          color: 'info'
        })

        await createCheckoutSession(priceId, {
          successUrl: `${window.location.origin}/settings/billing?success=true`,
          cancelUrl: window.location.href
        })
        return false
      }

      if (data.value?.status === 'success') {
        toast.add({
          title: t.value(direction === 'upgrade' ? 'stripe_upgraded' : 'stripe_plan_changed'),
          description: t.value(
            direction === 'upgrade' ? 'stripe_upgraded_desc' : 'stripe_plan_changed_desc'
          ),
          color: 'success'
        })
        // Return true to indicate success so caller can trigger UI refresh
        return true
      }
    } catch (err: any) {
      console.error(`${direction} error:`, err)
      toast.add({
        title: t.value(
          direction === 'upgrade' ? 'stripe_upgrade_failed' : 'stripe_downgrade_failed'
        ),
        description: err.message || t.value('stripe_change_failed_desc'),
        color: 'error'
      })
    }
    return false
  }

  return {
    createCheckoutSession,
    openCustomerPortal,
    previewPlanChange,
    changePlan
  }
}
