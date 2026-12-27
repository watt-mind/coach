<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import PublicBreadcrumbs from '~/components/plans/PublicBreadcrumbs.vue'
  import PublicFacts from '~/components/plans/PublicFacts.vue'
  import { eventTypeLabel } from '~/utils/event-labels'
  import { sanitizeCallbackUrl } from '#shared/safe-callback-url'

  const props = defineProps<{
    slug: string
    campaignSlug?: string | null
  }>()

  const { t } = useTranslate('partners')
  const { t: tEvents } = useTranslate('events')
  const { formatLocalizedDate } = useLocalizedDate()
  const localePath = useLocalePath()
  const route = useRoute()
  const toast = useToast()
  const { data: session } = useAuth()
  const {
    trackPartnerEventView,
    trackPartnerEventJoinStart,
    trackPartnerEventJoinCompleted,
    trackPartnerEventJoinAlreadyExists,
    trackOfficialEventRegistrationClick
  } = useAnalytics()

  const joining = ref(false)
  const showConfirm = ref(false)
  const priority = ref<'LOW' | 'MEDIUM' | 'HIGH'>('HIGH')
  const phase = ref('BUILD')

  const {
    data: payload,
    pending: loading,
    error: fetchError,
    refresh: refreshEvent
  } = await useFetch<any, Error, string & {}>(() => `/api/public-events/${props.slug}`)
  const error = computed(() => (fetchError.value ? t.value('error_event_not_found') : null))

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

  const event = computed(() => payload.value?.event)
  const enrollment = computed(() => payload.value?.enrollment)

  if (import.meta.server && !event.value) {
    const reqEvent = useRequestEvent()
    if (reqEvent) setResponseStatus(reqEvent, (fetchError.value as any)?.statusCode ?? 404)
  }

  const locationLabel = computed(() => {
    if (!event.value) return null
    if (event.value.isVirtual) return t.value('virtual')
    return (
      event.value.location ||
      [event.value.city, event.value.country].filter(Boolean).join(', ') ||
      null
    )
  })

  // Event dates are calendar days at UTC midnight.
  const dateLabel = computed(() =>
    event.value
      ? formatLocalizedDate(event.value.date, {
          weekday: 'short',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
          timeZone: 'UTC'
        })
      : ''
  )

  const facts = computed(() => {
    const { startTime, timezone, distance, elevation, type, subType } = event.value
    return [
      {
        label: t.value('date_label'),
        text: dateLabel.value,
        note: startTime ? `${startTime} (${timezone})` : ''
      },
      { label: t.value('location_label'), text: locationLabel.value || t.value('tba') },
      {
        label: t.value('course_label'),
        text: [
          distance && t.value('course_distance', { distance }),
          elevation && t.value('course_elevation', { elevation })
        ]
          .filter(Boolean)
          .join(' · ')
      },
      {
        label: t.value('sport_label'),
        text: [type, subType]
          .filter(Boolean)
          .map((value) => eventTypeLabel(tEvents.value, value))
          .join(' · ')
      }
    ].filter((fact) => fact.text)
  })

  const runtimeConfig = useRuntimeConfig()
  const requestUrl = useRequestURL()

  const seoTitle = computed(() => event.value?.title || t.value('event_unavailable_title'))
  const seoDescription = computed(() => {
    if (!event.value) return t.value('directory_events_meta_description')
    if (event.value.description) return event.value.description
    const place = locationLabel.value
    const parts = [event.value.organizerName, dateLabel.value, place].filter(Boolean)
    return parts.join(' · ')
  })
  const canonicalUrl = computed(() => {
    const base = String(runtimeConfig.public.siteUrl || requestUrl.origin).replace(/\/$/, '')
    return `${base}/events/${props.slug}`
  })
  const ogImage = computed(() => event.value?.imageUrl || undefined)

  useSeoMeta({
    title: () => seoTitle.value,
    description: () => seoDescription.value,
    ogTitle: () => seoTitle.value,
    ogDescription: () => seoDescription.value,
    ogUrl: () => canonicalUrl.value,
    ogImage: () => ogImage.value,
    twitterCard: 'summary_large_image',
    twitterTitle: () => seoTitle.value,
    twitterDescription: () => seoDescription.value,
    twitterImage: () => ogImage.value
  })

  useHead(() => ({
    link: event.value ? [{ rel: 'canonical', href: canonicalUrl.value }] : []
  }))

  const callbackPath = computed(() =>
    sanitizeCallbackUrl(
      `/events/${props.slug}?join=1${props.campaignSlug ? `&campaign=${props.campaignSlug}` : ''}`,
      '/dashboard'
    )
  )
  const signupUrl = computed(() => `/join?callbackUrl=${encodeURIComponent(callbackPath.value)}`)
  const loginUrl = computed(() => `/login?callbackUrl=${encodeURIComponent(callbackPath.value)}`)

  async function fetchEvent() {
    await refreshEvent()
  }

  async function joinEvent() {
    if (!session.value) {
      trackPartnerEventJoinStart(props.campaignSlug || null, props.slug)
      await navigateTo(signupUrl.value)
      return
    }

    joining.value = true
    try {
      trackPartnerEventJoinStart(props.campaignSlug || null, props.slug)
      const response = await $fetch<any, string & {}>(`/api/public-events/${props.slug}/join`, {
        method: 'POST',
        body: { priority: priority.value, phase: phase.value }
      })
      if (response.status === 'ALREADY_JOINED') {
        trackPartnerEventJoinAlreadyExists(props.campaignSlug || null, props.slug)
      } else {
        trackPartnerEventJoinCompleted(props.campaignSlug || null, props.slug)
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
      showConfirm.value = false
      await fetchEvent()
    } catch {
      toast.add({
        title: t.value('toast_add_event_failed'),
        description: t.value('toast_try_again'),
        color: 'error'
      })
    } finally {
      joining.value = false
    }
  }

  function onOfficialRegistrationClick() {
    trackOfficialEventRegistrationClick(props.campaignSlug || null, props.slug)
  }

  onMounted(() => {
    if (event.value) {
      trackPartnerEventView(props.campaignSlug || null, props.slug)
    }
  })

  watch(event, (nextEvent, previousEvent) => {
    if (import.meta.client && nextEvent?.slug && nextEvent.slug !== previousEvent?.slug) {
      trackPartnerEventView(props.campaignSlug || null, props.slug)
    }
  })

  let autoPromptHandled = false

  watch(
    () => [props.slug, route.query.join],
    () => {
      autoPromptHandled = false
    }
  )

  watchEffect(() => {
    if (
      import.meta.client &&
      !autoPromptHandled &&
      session.value &&
      payload.value &&
      !loading.value &&
      route.query.join === '1' &&
      !enrollment.value?.enrolled &&
      !joining.value &&
      !showConfirm.value
    ) {
      autoPromptHandled = true
      showConfirm.value = true
    }
  })
</script>

<template>
  <div>
    <section class="brand-surface bg-default">
      <div class="public-wrap py-10 lg:py-16">
        <USkeleton v-if="loading" class="h-60 rounded-xl" />

        <template v-else-if="error || !event">
          <h1 class="public-title">{{ t('event_unavailable_title') }}</h1>
          <p class="public-lead mt-4">{{ error }}</p>
          <div class="mt-6 flex flex-wrap gap-3">
            <UButton to="/calendar" size="lg" class="min-h-11">{{
              t('directory_browse_events')
            }}</UButton>
            <UButton
              :to="localePath('/')"
              color="neutral"
              variant="outline"
              size="lg"
              class="min-h-11"
              >{{ t('back_to_home') }}</UButton
            >
          </div>
        </template>

        <template v-else>
          <PublicBreadcrumbs :items="[{ label: t('directory_events_title'), to: '/calendar' }]" />
          <h1 class="public-title [overflow-wrap:anywhere]">{{ event.title }}</h1>
          <p class="public-lead mt-4">{{ t('organized_by', { name: event.organizerName }) }}</p>

          <PublicFacts :items="facts" class="mt-8" />

          <div class="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <UButton
              v-if="enrollment?.enrolled && enrollment.goalId"
              to="/profile/goals"
              size="lg"
              class="min-h-12 justify-center px-6"
              >{{ t('already_in_goals') }}</UButton
            >
            <UButton
              v-else
              size="lg"
              class="min-h-12 justify-center px-6 font-semibold"
              :loading="joining"
              @click="session ? (showConfirm = true) : joinEvent()"
              >{{ session ? t('add_as_training_goal') : t('sign_up_to_add_goal') }}</UButton
            >
            <UButton
              v-if="event.registrationUrl"
              :to="event.registrationUrl"
              target="_blank"
              rel="noopener noreferrer"
              color="neutral"
              variant="outline"
              size="lg"
              class="min-h-12 justify-center px-6"
              @click="onOfficialRegistrationClick"
              >{{ t('official_race_registration') }}</UButton
            >
            <UButton
              v-if="!session"
              :to="loginUrl"
              color="neutral"
              variant="ghost"
              size="lg"
              class="min-h-12 justify-center"
              >{{ t('already_have_account') }}</UButton
            >
          </div>
          <p class="mt-4 max-w-[62ch] text-muted">{{ t('training_goal_alert_desc') }}</p>
        </template>
      </div>
    </section>

    <section v-if="event?.description" class="public-section">
      <div class="public-wrap">
        <p class="max-w-[70ch] text-lg whitespace-pre-wrap">{{ event.description }}</p>
      </div>
    </section>

    <UModal v-model:open="showConfirm" :title="t('confirm_goal_title')">
      <template #body>
        <p>{{ t('confirm_goal_body', { title: event?.title }) }}</p>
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
            @click="showConfirm = false"
            >{{ t('cancel') }}</UButton
          >
          <UButton class="min-h-11" :loading="joining" @click="joinEvent">{{
            t('confirm_and_add')
          }}</UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
