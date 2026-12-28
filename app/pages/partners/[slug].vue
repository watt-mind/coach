<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import PublicFacts from '~/components/plans/PublicFacts.vue'
  import { sanitizeCallbackUrl } from '#shared/safe-callback-url'

  const { serverError } = useServerMessage()

  definePageMeta({
    layout: 'public',
    auth: false
  })

  const { t } = useTranslate('partners')
  const { formatLocalizedDate } = useLocalizedDate()
  const localePath = useLocalePath()
  const route = useRoute()
  const router = useRouter()
  const toast = useToast()
  const { data: session } = useAuth()
  const userStore = useUserStore()
  const {
    trackPartnerPageView,
    trackPartnerSignupStart,
    trackPartnerRedemption,
    trackPartnerEventJoinStart,
    trackPartnerEventJoinCompleted,
    trackPartnerEventJoinAlreadyExists,
    trackOfficialEventRegistrationClick
  } = useAnalytics()

  const slug = computed(() => String(route.params.slug || '').toLowerCase())
  const {
    data: campaignData,
    pending: loading,
    error: fetchError,
    refresh: refreshCampaign
  } = await (useFetch as any)(() => `/api/partners/${slug.value}`, {
    key: () => `partner-campaign-${slug.value}`
  })

  if (import.meta.server && (!campaignData.value?.campaign || fetchError.value)) {
    const event = useRequestEvent()
    if (event) setResponseStatus(event, fetchError.value?.statusCode ?? 404)
  }

  const error = computed(() => (fetchError.value ? t.value('error_offer_not_found') : null))
  const redeeming = ref(false)
  const autoRedeeming = ref(false)
  const joiningSlug = ref<string | null>(null)
  const redemptionResult = ref<any>(null)
  const confirmEvent = ref<any>(null)
  const priority = ref<'LOW' | 'MEDIUM' | 'HIGH'>('HIGH')
  const phase = ref('BUILD')

  const longDate = { day: 'numeric', month: 'long', year: 'numeric' } as const
  const formatDate = (iso: string) => formatLocalizedDate(iso, longDate)

  const priorityItems = computed(() => [
    { label: t.value('priority_high'), value: 'HIGH' },
    { label: t.value('priority_medium'), value: 'MEDIUM' },
    { label: t.value('priority_low'), value: 'LOW' }
  ])

  const phaseItems = computed(() => [
    { label: t.value('phase_build'), value: 'BUILD' },
    { label: t.value('phase_base'), value: 'BASE' },
    { label: t.value('phase_peak'), value: 'PEAK' },
    { label: t.value('phase_taper'), value: 'TAPER' }
  ])

  const callbackPath = computed(() =>
    sanitizeCallbackUrl(`/partners/${slug.value}?redeem=1`, '/dashboard')
  )
  const signupUrl = computed(() => `/join?callbackUrl=${encodeURIComponent(callbackPath.value)}`)
  const loginUrl = computed(() => `/login?callbackUrl=${encodeURIComponent(callbackPath.value)}`)

  const availability = computed(() => campaignData.value?.campaign?.availability || 'DISABLED')
  const campaign = computed(() => campaignData.value?.campaign)
  const userState = computed(() => campaignData.value?.userState)
  const events = computed(() => campaign.value?.events || [])
  const hasRedeemed = computed(
    () => Boolean(userState.value?.alreadyRedeemed) || Boolean(redemptionResult.value)
  )

  const headline = computed(() => {
    if (!campaign.value) return t.value('headline_fallback')
    return t.value('headline', {
      days: campaign.value.accessDurationDays,
      tier: campaign.value.grantedTier,
      partner: campaign.value.partnerName
    })
  })

  const benefitCopy = computed(() => {
    if (!campaign.value) return ''
    if (campaign.value.grantedTier === 'PRO') {
      return t.value('benefit_pro')
    }
    return t.value('benefit_supporter')
  })

  const statusMessage = computed(() => {
    if (loading.value) return null
    if (error.value) return error.value

    if (redemptionResult.value) {
      const endsAt = redemptionResult.value.redemption?.endsAt
      const tier = redemptionResult.value.redemption?.grantedTier || campaign.value?.grantedTier
      if (endsAt && tier) {
        return t.value('toast_access_until', {
          tier,
          date: formatDate(endsAt)
        })
      }
      if (redemptionResult.value.status === 'ALREADY_REDEEMED') {
        return t.value('status_already_redeemed')
      }
    }

    switch (availability.value) {
      case 'DISABLED':
        return t.value('status_disabled')
      case 'NOT_STARTED':
        return t.value('status_not_started')
      case 'EXPIRED':
        return t.value('status_expired')
      case 'CAPACITY_REACHED':
        return t.value('status_capacity', { max: campaign.value?.maxRedemptions || 0 })
      default:
        if (userState.value?.alreadyRedeemed) {
          return t.value('status_already_redeemed')
        }
        return null
    }
  })

  const facts = computed(() => [
    { label: t.value('headline_fallback'), text: campaign.value?.campaignName || '' },
    { label: t.value('payment_label'), text: t.value('payment_value') },
    { label: t.value('billing_label'), text: t.value('billing_value') }
  ])

  const canRedeem = computed(() => {
    return (
      availability.value === 'AVAILABLE' &&
      session.value &&
      !userState.value?.alreadyRedeemed &&
      !redemptionResult.value
    )
  })

  const ctaLabel = computed(() => {
    if (!session.value) return t.value('cta_sign_up_redeem')
    if (canRedeem.value) return t.value('cta_redeem')
    if (userState.value?.alreadyRedeemed || redemptionResult.value) {
      return t.value('cta_redeemed')
    }
    return t.value('cta_unavailable')
  })

  // Event dates are calendar days at UTC midnight.
  function formatEventDate(iso: string) {
    return formatLocalizedDate(iso, { ...longDate, timeZone: 'UTC' })
  }

  function eventLocation(event: any) {
    if (event.isVirtual) return t.value('virtual')
    return (
      event.location || [event.city, event.country].filter(Boolean).join(', ') || t.value('tba')
    )
  }

  function redeemErrorDescription(err: any) {
    const reason = err.data?.reason || err.data?.data?.reason
    switch (reason) {
      case 'disabled':
        return t.value('status_disabled')
      case 'not_started':
        return t.value('status_not_started')
      case 'expired':
        return t.value('status_expired')
      case 'capacity_reached':
        return t.value('status_capacity', { max: campaign.value?.maxRedemptions || 0 })
      default:
        return t.value('toast_try_again')
    }
  }

  async function fetchCampaign() {
    await refreshCampaign()
  }

  async function redeemOffer() {
    if (!session.value) {
      trackPartnerSignupStart(slug.value)
      await navigateTo(signupUrl.value)
      return
    }

    redeeming.value = true
    try {
      const response = await $fetch<any, string & {}>(`/api/partners/${slug.value}/redeem`, {
        method: 'POST'
      })
      redemptionResult.value = response
      trackPartnerRedemption(
        slug.value,
        response.status === 'ALREADY_REDEEMED' ? 'already_redeemed' : 'completed'
      )
      await userStore.fetchUser(true)
      await fetchCampaign()

      const endsAt = response.redemption?.endsAt
      const tier = response.redemption?.grantedTier
      toast.add({
        title:
          response.status === 'ALREADY_REDEEMED'
            ? t.value('toast_already_redeemed')
            : t.value('toast_offer_activated'),
        description:
          endsAt && tier
            ? t.value('toast_access_until', {
                tier,
                date: formatDate(endsAt)
              })
            : t.value('status_already_redeemed'),
        color: 'success'
      })

      if (events.value.length === 1 && !events.value[0]?.enrollment?.enrolled) {
        confirmEvent.value = events.value[0]
      }
    } catch (err: any) {
      const reason =
        err.data?.reason ||
        err.data?.data?.reason ||
        err.data?.data?.code ||
        err.data?.message ||
        'unknown'
      trackPartnerRedemption(slug.value, 'rejected', reason)
      toast.add({
        title: t.value('toast_redeem_failed'),
        description: redeemErrorDescription(err),
        color: 'error'
      })
    } finally {
      redeeming.value = false
    }
  }

  async function joinEvent(event: any) {
    if (!session.value) {
      trackPartnerEventJoinStart(slug.value, event.slug)
      await navigateTo(signupUrl.value)
      return
    }

    joiningSlug.value = event.slug
    try {
      trackPartnerEventJoinStart(slug.value, event.slug)
      const response = await $fetch<any, string & {}>(`/api/public-events/${event.slug}/join`, {
        method: 'POST',
        body: { priority: priority.value, phase: phase.value }
      })
      if (response.status === 'ALREADY_JOINED') {
        trackPartnerEventJoinAlreadyExists(slug.value, event.slug)
      } else {
        trackPartnerEventJoinCompleted(slug.value, event.slug)
      }
      toast.add({
        title:
          response.status === 'ALREADY_JOINED'
            ? t.value('toast_already_added')
            : t.value('toast_goal_created'),
        description:
          response.status === 'ALREADY_JOINED'
            ? t.value('toast_already_in_goals_desc')
            : t.value('toast_goal_added_desc'),
        color: 'success'
      })
      confirmEvent.value = null
      await fetchCampaign()
    } catch {
      toast.add({
        title: t.value('toast_add_event_failed'),
        description: t.value('toast_try_again'),
        color: 'error'
      })
    } finally {
      joiningSlug.value = null
    }
  }

  onMounted(() => {
    if (campaignData.value?.campaign?.availability) {
      trackPartnerPageView(slug.value, campaignData.value.campaign.availability)
    }
  })

  watchEffect(() => {
    if (
      import.meta.client &&
      session.value &&
      campaignData.value &&
      !loading.value &&
      route.query.redeem === '1' &&
      canRedeem.value &&
      !redeeming.value &&
      !autoRedeeming.value
    ) {
      autoRedeeming.value = true
      redeemOffer().finally(() => {
        autoRedeeming.value = false
        router.replace({ path: route.path, query: {} })
      })
    }
  })

  useSeoMeta({
    title: () => (error.value ? t.value('offer_unavailable_title') : headline.value),
    description: () => benefitCopy.value || t.value('meta_partner_fallback'),
    robots: 'noindex, nofollow'
  })
</script>

<template>
  <div>
    <section class="brand-surface bg-default">
      <div class="public-wrap py-10 lg:py-16">
        <div v-if="loading" role="status" :aria-label="t('loading_offer')">
          <USkeleton class="h-72 rounded-xl" />
        </div>

        <template v-else-if="error || !campaign">
          <h1 class="public-title">{{ t('offer_unavailable_title') }}</h1>
          <p class="public-lead mt-4">{{ error }}</p>
          <UButton :to="localePath('/')" size="lg" class="public-action mt-6">{{
            t('back_to_home')
          }}</UButton>
        </template>

        <template v-else>
          <h1 class="public-title max-w-[18ch] [overflow-wrap:anywhere]">{{ headline }}</h1>
          <p class="public-lead mt-4">{{ benefitCopy }}</p>
          <PublicFacts :items="facts" class="mt-8" />

          <p
            v-if="statusMessage"
            role="status"
            class="mt-8 rounded-lg bg-muted px-4 py-3 font-medium"
          >
            {{ statusMessage }}
          </p>

          <div class="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <UButton
              v-if="session && hasRedeemed"
              to="/dashboard"
              size="lg"
              class="public-action"
              >{{ t('go_to_dashboard') }}</UButton
            >
            <UButton
              v-else
              size="lg"
              class="public-action"
              :loading="redeeming || autoRedeeming"
              :disabled="Boolean(session) && !canRedeem"
              @click="redeemOffer"
              >{{ ctaLabel }}</UButton
            >
            <UButton
              v-if="!session"
              :to="loginUrl"
              color="neutral"
              variant="ghost"
              size="lg"
              class="public-action"
              >{{ t('already_have_account') }}</UButton
            >
          </div>

          <div class="mt-4 max-w-[62ch] space-y-1 text-muted">
            <p>{{ t('after_days', { days: campaign.accessDurationDays }) }}</p>
            <p v-if="campaign.maxRedemptions">
              {{ t('capacity', { max: campaign.maxRedemptions, count: campaign.redemptionCount }) }}
            </p>
          </div>
        </template>
      </div>
    </section>

    <section v-if="campaign && events.length" class="public-section">
      <div class="public-wrap">
        <h2 class="public-heading">
          {{ hasRedeemed ? t('next_step_add_event') : t('associated_events') }}
        </h2>
        <p class="public-lead mt-4">{{ t('event_goal_disclaimer') }}</p>

        <ul class="mt-8 space-y-4">
          <li
            v-for="event in events"
            :key="event.slug"
            class="rounded-xl border border-default bg-default p-5 sm:p-6"
          >
            <div class="flex items-start justify-between gap-3">
              <h3 class="text-xl font-semibold text-highlighted [overflow-wrap:anywhere]">
                {{ event.title }}
              </h3>
              <UBadge v-if="event.isPrimary && events.length > 1" color="neutral" variant="soft">{{
                t('primary_badge')
              }}</UBadge>
            </div>
            <p class="mt-1">{{ formatEventDate(event.date) }} · {{ eventLocation(event) }}</p>
            <p class="mt-1 text-sm text-muted">
              {{
                [
                  event.organizerName,
                  event.distance && t('course_distance', { distance: event.distance }),
                  event.elevation != null && t('course_elevation', { elevation: event.elevation })
                ]
                  .filter(Boolean)
                  .join(' · ')
              }}
            </p>

            <div class="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <UButton
                v-if="event.enrollment?.enrolled"
                to="/profile/goals"
                color="neutral"
                variant="outline"
                class="min-h-11 justify-center"
                >{{ t('already_in_goals') }}</UButton
              >
              <UButton
                v-else
                color="neutral"
                variant="outline"
                class="min-h-11 justify-center"
                :loading="joiningSlug === event.slug"
                @click="session ? (confirmEvent = event) : navigateTo(loginUrl)"
                >{{ session ? t('add_to_goals') : t('log_in_to_add_goal') }}</UButton
              >
              <UButton
                v-if="event.registrationUrl"
                :to="event.registrationUrl"
                target="_blank"
                rel="noopener noreferrer"
                color="neutral"
                variant="outline"
                class="min-h-11 justify-center"
                @click="trackOfficialEventRegistrationClick(slug, event.slug)"
                >{{ t('official_registration') }}</UButton
              >
              <UButton
                :to="`/events/${event.slug}?campaign=${slug}`"
                color="neutral"
                variant="ghost"
                class="min-h-11 justify-center"
                >{{ t('event_details') }}</UButton
              >
            </div>
          </li>
        </ul>
      </div>
    </section>

    <UModal
      :open="Boolean(confirmEvent)"
      :title="t('confirm_goal_title')"
      @update:open="(open) => !open && (confirmEvent = null)"
    >
      <template #body>
        <p>{{ t('confirm_goal_body', { title: confirmEvent?.title }) }}</p>
        <div class="mt-5 grid gap-4 sm:grid-cols-2">
          <UFormField :label="t('priority_label')">
            <USelect
              v-model="priority"
              :items="priorityItems"
              class="min-h-11 w-full"
              :ui="{ content: 'min-w-fit' }"
            />
          </UFormField>
          <UFormField :label="t('phase_label')">
            <USelect
              v-model="phase"
              :items="phaseItems"
              class="min-h-11 w-full"
              :ui="{ content: 'min-w-fit' }"
            />
          </UFormField>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full flex-wrap justify-end gap-2">
          <UButton
            color="neutral"
            variant="outline"
            class="min-h-11"
            @click="confirmEvent = null"
            >{{ t('cancel') }}</UButton
          >
          <UButton
            class="min-h-11"
            :loading="Boolean(joiningSlug)"
            @click="confirmEvent && joinEvent(confirmEvent)"
            >{{ t('confirm_and_add') }}</UButton
          >
        </div>
      </template>
    </UModal>
  </div>
</template>
