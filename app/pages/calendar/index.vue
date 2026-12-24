<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { eventTypeLabel } from '~/utils/event-labels'

  definePageMeta({
    layout: 'public',
    auth: false
  })

  const { t } = useTranslate('partners')
  const { t: tEvents } = useTranslate('events')
  const { data: session } = useAuth()
  const { formatLocalizedDate } = useLocalizedDate()
  const siteOrigin = String(useRuntimeConfig().public.siteUrl || useRequestURL().origin).replace(
    /\/$/,
    ''
  )

  const { data, pending, error, refresh } = await useFetch('/api/public-events', {
    key: 'public-events-directory'
  })

  const events = computed(() => data.value?.events || [])

  const canonicalUrl = computed(() => `${siteOrigin}/calendar`)

  useSeoMeta({
    title: () => t.value('directory_events_meta_title'),
    description: () => t.value('directory_events_meta_description'),
    ogTitle: () => t.value('directory_events_meta_title'),
    ogDescription: () => t.value('directory_events_meta_description'),
    ogUrl: () => canonicalUrl.value,
    twitterCard: 'summary_large_image'
  })

  useHead(() => ({
    link: [{ rel: 'canonical', href: canonicalUrl.value }]
  }))

  // Event dates are calendar days at UTC midnight.
  const dayMonth = (iso: string) =>
    formatLocalizedDate(iso, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC'
    })
  const year = (iso: string) => formatLocalizedDate(iso, { year: 'numeric', timeZone: 'UTC' })

  const ownEventPath = computed(() =>
    session.value ? '/events' : `/join?callbackUrl=${encodeURIComponent('/events')}`
  )

  function details(event: any) {
    return [
      event.type && eventTypeLabel(tEvents.value, event.type),
      event.distance && t.value('course_distance', { distance: event.distance }),
      event.elevation && t.value('course_elevation', { elevation: event.elevation })
    ]
      .filter(Boolean)
      .join(' · ')
  }

  function locationLabel(event: {
    isVirtual: boolean
    location: string | null
    city: string | null
    country: string | null
  }) {
    if (event.isVirtual) return t.value('virtual')
    return (
      event.location || [event.city, event.country].filter(Boolean).join(', ') || t.value('tba')
    )
  }
</script>

<template>
  <div>
    <section class="brand-surface bg-default">
      <div class="public-wrap py-10 lg:py-16">
        <h1 class="public-title">{{ t('directory_events_title') }}</h1>
        <p class="public-lead mt-4">{{ t('directory_events_subtitle') }}</p>
      </div>
    </section>

    <section class="public-section">
      <div class="public-wrap">
        <div v-if="pending" class="space-y-4">
          <USkeleton v-for="i in 3" :key="i" class="h-28 rounded-xl" />
        </div>

        <template v-else-if="error">
          <h2 class="public-heading">{{ t('directory_events_error') }}</h2>
          <UButton size="lg" class="mt-6 min-h-11" @click="() => refresh()">{{
            t('try_again')
          }}</UButton>
        </template>

        <template v-else-if="!events.length">
          <h2 class="public-heading">{{ t('directory_events_empty') }}</h2>
          <p class="public-lead mt-4">{{ t('directory_events_empty_text') }}</p>
          <UButton :to="ownEventPath" size="lg" class="mt-6 min-h-11 px-5 font-semibold">{{
            t('directory_events_add_own')
          }}</UButton>
        </template>

        <ul v-else class="space-y-4">
          <li v-for="event in events" :key="event.slug">
            <NuxtLink
              :to="event.publicUrl"
              class="flex flex-col gap-3 rounded-xl border border-default bg-default p-5 transition-colors hover:border-primary sm:flex-row sm:gap-8 sm:p-6"
            >
              <p class="shrink-0 sm:w-36">
                <span class="block text-xl font-semibold text-highlighted">{{
                  dayMonth(event.date)
                }}</span>
                <span class="text-sm text-muted">{{ year(event.date) }}</span>
              </p>
              <div class="min-w-0 flex-1">
                <h2 class="text-xl font-semibold text-highlighted [overflow-wrap:anywhere]">
                  {{ event.title }}
                </h2>
                <p class="mt-1">{{ locationLabel(event) }}</p>
                <p v-if="details(event)" class="mt-1 text-sm text-muted">{{ details(event) }}</p>
              </div>
              <p class="text-sm text-muted sm:max-w-56 sm:text-right">{{ event.organizerName }}</p>
            </NuxtLink>
          </li>
        </ul>
      </div>
    </section>
  </div>
</template>
