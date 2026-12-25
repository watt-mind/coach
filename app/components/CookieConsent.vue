<template>
  <section
    v-if="isOpen && !isCoveringConsent"
    ref="banner"
    aria-labelledby="cookie-consent-title"
    tabindex="-1"
    class="fixed inset-x-3 bottom-[calc(0.75rem+var(--tab-bar,0px))] z-40 rounded-xl border border-default bg-default p-4 text-default shadow-lg outline-none sm:left-auto sm:right-4 sm:w-96 print:hidden"
  >
    <div class="flex items-start justify-between gap-2">
      <h2 id="cookie-consent-title" class="text-base font-semibold text-highlighted">
        {{ t('title') }}
      </h2>
      <UButton
        v-if="isReopened && choice"
        icon="i-ph-x-bold"
        color="neutral"
        variant="ghost"
        size="sm"
        class="-me-1 -mt-1"
        :aria-label="t('close')"
        @click="close"
      />
    </div>
    <p class="mt-1 text-sm text-muted">
      {{ t('text') }}
      <NuxtLink to="/cookies" class="text-default underline underline-offset-2">{{
        t('policy_link')
      }}</NuxtLink>
    </p>
    <p v-if="isReopened && choice" class="mt-2 text-sm font-medium text-default">
      {{ choice === 'all' ? t('current_accepted') : t('current_rejected') }}
    </p>
    <!-- Both answers look the same on purpose: refusing has to be as easy as agreeing. -->
    <div class="mt-3 grid grid-cols-2 gap-2">
      <UButton
        color="neutral"
        variant="outline"
        size="lg"
        block
        class="min-h-11"
        @click="choose('essential')"
      >
        {{ t('reject') }}
      </UButton>
      <UButton
        color="neutral"
        variant="outline"
        size="lg"
        block
        class="min-h-11"
        @click="choose('all')"
      >
        {{ t('accept') }}
      </UButton>
    </div>
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('cookies')
  const { choice, isOpen, isReopened, choose, close } = useCookieConsent()
  const route = useRoute()
  // On a phone the banner hides the button that accepts the terms. It comes on the next page.
  const isCoveringConsent = computed(() => route.path === '/onboarding' && !isReopened.value)
  const banner = useTemplateRef<HTMLElement>('banner')

  // Opened with a "Cookie settings" button somewhere else on the page.
  watch(isReopened, async (reopened) => {
    if (!reopened) return
    await nextTick()
    banner.value?.focus()
  })
</script>
