<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('common')
  const { t: tCookies } = useTranslate('cookies')
  const localePath = useLocalePath()
  const { reopen } = useCookieConsent()

  const links = computed(() => [
    { label: t.value('footer.pricing'), to: localePath('/pricing') },
    { label: t.value('nav.integrations'), to: localePath('/works-with') },
    { label: t.value('footer.events'), to: '/calendar' },
    { label: t.value('footer.docs'), to: '/documentation' },
    { label: t.value('footer.changelog'), to: '/changelog' },
    { label: t.value('footer.support'), to: localePath('/support') },
    { label: t.value('footer.privacy'), to: '/privacy' },
    { label: t.value('footer.terms'), to: '/terms' },
    { label: t.value('footer.cookies'), to: '/cookies' },
    { label: 'Discord', to: 'https://discord.gg/dPYkzg49T9' },
    { label: 'GitHub', to: 'https://github.com/watt-mind/coach' }
  ])
</script>

<template>
  <footer class="brand-surface bg-(--public-deeper)">
    <div
      class="public-wrap flex flex-col gap-x-10 gap-y-4 py-7 text-[15px] lg:flex-row lg:items-center"
    >
      <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 lg:justify-start">
        <span class="whitespace-nowrap text-muted"
          >© {{ new Date().getFullYear() }} Coach Watts</span
        >
        <LanguageSwitcher class="ring ring-accented" />
      </div>
      <nav
        :aria-label="t('nav.more_pages')"
        class="grid grid-cols-[repeat(2,auto)] gap-x-5 min-[360px]:grid-cols-[repeat(3,auto)] lg:ms-auto lg:grid-cols-[repeat(6,auto)] lg:gap-x-8"
      >
        <NuxtLink
          v-for="link in links"
          :key="link.to"
          :to="link.to"
          class="inline-flex min-h-11 items-center text-toned underline-offset-4 hover:underline"
          >{{ link.label }}</NuxtLink
        >
        <button
          type="button"
          class="inline-flex min-h-11 cursor-pointer items-center whitespace-nowrap text-toned underline-offset-4 hover:underline"
          @click="reopen"
        >
          {{ tCookies('settings') }}
        </button>
      </nav>
    </div>
  </footer>
</template>
