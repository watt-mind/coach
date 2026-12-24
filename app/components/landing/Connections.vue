<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('landing')
  const localePath = useLocalePath()

  // Services an athlete can connect today. WHOOP takes no new connections.
  const SERVICES = [
    'Garmin',
    'Strava',
    'Intervals.icu',
    'Oura',
    'Polar',
    'Wahoo',
    'Withings',
    'Fitbit',
    'ROUVY',
    'Hevy',
    'Liftosaur',
    'Yazio'
  ]
</script>

<template>
  <section class="public-section bg-default">
    <div class="public-wrap">
      <div class="landing-split">
        <div>
          <h2 class="landing-heading medium">{{ t('connect_title') }}</h2>
          <p class="public-lead mt-4.5 max-w-[44ch]">{{ t('connect_text') }}</p>
          <NuxtLink :to="localePath('/works-with')" class="landing-link mt-3.5">{{
            t('connect_all')
          }}</NuxtLink>
        </div>
        <div>
          <ul class="grid grid-cols-2 gap-x-7 lg:grid-cols-3">
            <li
              v-for="service in SERVICES"
              :key="service"
              class="border-b border-default py-3 text-[clamp(18px,1.6vw,23px)] font-semibold tracking-[-0.015em] text-highlighted lg:py-4"
            >
              {{ service }}
            </li>
          </ul>
          <p class="mt-7 text-[17px] text-muted">{{ t('connect_telegram') }}</p>
        </div>
      </div>
      <div
        class="mt-8 flex flex-wrap items-center justify-between gap-x-10 gap-y-1.5 rounded-xl bg-canvas px-5 py-4.5 lg:mt-12 lg:px-7 lg:py-5"
      >
        <p class="text-lg">{{ t('source_text') }}</p>
        <a href="https://github.com/watt-mind/coach" class="landing-link">{{ t('source_link') }}</a>
      </div>
    </div>
  </section>
</template>
