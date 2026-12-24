<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { SESSIONS, type SessionKey } from '~/utils/landing-example'

  const props = defineProps<{ session: SessionKey }>()
  const { t } = useTranslate('landing')

  // The athlete is recovered again: a week later, on Saturday, or already on the long ride.
  const isLongRide = computed(() => props.session === 'full')
</script>

<template>
  <section class="closing brand-surface bg-default">
    <div class="public-wrap">
      <p class="when">
        {{ t(session === 'short' ? 'closing_next_week' : 'closing_saturday') }}
      </p>
      <h2>{{ t(isLongRide ? 'closing_title_long' : 'closing_title_full') }}</h2>
      <LandingMorningSignals morning="fresh" class="mt-5" />
      <div class="mt-8 flex flex-wrap items-center gap-x-8 gap-y-4.5">
        <UButton
          to="/join"
          class="min-h-14 justify-center rounded-xl px-7.5 text-lg font-semibold max-lg:w-full"
          >{{ t('start_free') }}</UButton
        >
        <p class="text-[clamp(18px,1.5vw,21px)] text-toned">{{ t('closing_text') }}</p>
      </div>
    </div>
    <div class="bars">
      <LandingSessionBars :steps="isLongRide ? SESSIONS.long : SESSIONS.full" />
    </div>
  </section>
</template>

<style scoped>
  .closing {
    padding-top: clamp(64px, 8vw, 120px);
    overflow: hidden;
  }
  .when {
    margin-bottom: 14px;
    font-size: clamp(18px, 1.6vw, 23px);
    font-weight: 600;
    color: var(--ui-primary);
  }
  h2 {
    max-width: 12ch;
    font-size: clamp(42px, 7.4vw, 116px);
    font-weight: 700;
    line-height: 0.98;
    letter-spacing: -0.05em;
    text-wrap: balance;
    color: var(--ui-text-highlighted);
  }
  h2:not(:lang(en), :lang(hu)) {
    max-width: 15ch;
    font-size: clamp(34px, 5.6vw, 86px);
  }
  h2:is(:lang(ja), :lang(zh)) {
    line-height: 1.2;
    letter-spacing: -0.02em;
  }
  .bars {
    height: clamp(150px, 22vw, 320px);
    margin-top: clamp(40px, 5vw, 72px);
  }
</style>
