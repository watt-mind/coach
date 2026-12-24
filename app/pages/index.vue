<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { chosenSession, type Choice, type Morning } from '~/utils/landing-example'
  import '~/assets/css/landing.css'

  const { t } = useTranslate('landing')
  const { status } = useAuth()

  definePageMeta({
    layout: 'public',
    auth: false,
    startInPage: true
  })

  // Every section shows the same example athlete, so all of them follow these two.
  const morning = ref<Morning>('heavy')
  const choice = ref<Choice>(null)
  const session = computed(() => chosenSession(morning.value, choice.value))

  useSeoMeta({
    title: () => t.value('seo_title'),
    ogTitle: () => t.value('seo_title'),
    description: () => t.value('seo_description'),
    ogDescription: () => t.value('seo_description'),
    ogImage: '/images/og-image.png',
    twitterCard: 'summary_large_image',
    twitterTitle: () => t.value('seo_title'),
    twitterDescription: () => t.value('seo_description'),
    twitterImage: '/images/og-image.png'
  })

  const route = useRoute()

  // Only redirect if authenticated, otherwise stay on landing page.
  // ?preview=1 keeps the marketing page visible under AUTH_BYPASS_USER.
  watchEffect(() => {
    if (status.value === 'authenticated' && route.query.preview !== '1') {
      navigateTo('/dashboard')
    }
  })
</script>

<template>
  <div>
    <LandingHero v-model:morning="morning" v-model:choice="choice" />
    <LandingEvidence :morning="morning" />
    <LandingReview />
    <LandingFuel :session="session" />
    <LandingWeek :session="session" />
    <LandingConnections />
    <LandingPlans />
    <LandingFaq />
    <LandingClosing :session="session" />
  </div>
</template>
