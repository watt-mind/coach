<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('common')
  const route = useRoute()
  const localePath = useLocalePath()
  const { data: authData, status } = useAuth()

  const isAuthPage = computed(() => route.path === '/join' || route.path === '/login')
  // A page with its own "Start free" at the top sets `startInPage` and says when it is out of view.
  const startScrolledAway = useState('public-start-scrolled-away', () => false)
  const showsStart = computed(() => !route.meta.startInPage || startScrolledAway.value)
  const isSignedIn = computed(
    () => status.value === 'authenticated' || Boolean(authData.value?.user)
  )

  const links = computed(() => [
    { label: t.value('nav.how_it_works'), to: localePath('/', '#how-it-works') },
    { label: t.value('nav.integrations'), to: localePath('/works-with') },
    { label: t.value('nav.pricing'), to: localePath('/pricing') },
    { label: t.value('nav.training_plans'), to: '/training-plans' }
  ])

  const isOpen = ref(false)
  watch(
    () => route.fullPath,
    () => {
      isOpen.value = false
    }
  )
</script>

<template>
  <header class="brand-surface sticky top-0 z-40 bg-default" @keydown.esc="isOpen = false">
    <a
      href="#main"
      class="sr-only rounded-lg bg-white px-4 py-2 font-medium text-black focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-10"
      >{{ t('nav.skip_to_content') }}</a
    >
    <div class="public-wrap flex h-16 items-center gap-3 lg:h-[72px] lg:gap-8">
      <NuxtLink :to="localePath('/')" class="shrink-0 py-3">
        <img
          src="/media/logo-lettering-dark.svg"
          alt="Coach Watts"
          width="688"
          height="55"
          class="h-[15px] w-auto sm:h-[18px] lg:h-[22px]"
        />
      </NuxtLink>

      <nav v-if="!isAuthPage" :aria-label="t('nav.menu')" class="hidden items-center gap-7 lg:flex">
        <NuxtLink
          v-for="link in links"
          :key="link.to"
          :to="link.to"
          class="py-2.5 text-[15px] font-medium whitespace-nowrap text-default underline-offset-4 hover:underline"
          >{{ link.label }}</NuxtLink
        >
      </nav>

      <div class="ms-auto flex items-center gap-1 lg:gap-2">
        <div class="hidden items-center gap-1 lg:flex">
          <LanguageSwitcher />
          <ColorModeButton />
        </div>
        <template v-if="!isAuthPage">
          <UButton
            v-if="isSignedIn"
            to="/dashboard"
            class="rounded-lg px-4 font-semibold max-sm:hidden"
            >{{ t('nav.dashboard') }}</UButton
          >
          <template v-else>
            <UButton
              to="/login"
              color="neutral"
              variant="ghost"
              class="hidden rounded-lg whitespace-nowrap lg:inline-flex"
              >{{ t('nav.sign_in') }}</UButton
            >
            <UButton
              v-if="showsStart"
              to="/join"
              class="rounded-lg px-4 font-semibold whitespace-nowrap max-sm:px-3 max-[374px]:hidden"
              ><span class="max-sm:hidden">{{ t('nav.get_started') }}</span
              ><span class="sm:hidden">{{ t('nav.get_started_short') }}</span></UButton
            >
          </template>
        </template>
        <UButton
          color="neutral"
          variant="ghost"
          size="lg"
          square
          class="-me-2.5 size-11 justify-center lg:hidden"
          :icon="isOpen ? 'i-ph-x-bold' : 'i-ph-list-bold'"
          :aria-label="t('nav.menu')"
          :aria-expanded="isOpen"
          aria-controls="public-menu"
          @click="
            () => {
              isOpen = !isOpen
            }
          "
        />
      </div>
    </div>

    <div
      v-show="isOpen"
      id="public-menu"
      class="public-wrap max-h-[calc(100dvh-4rem)] overflow-y-auto pb-5 lg:hidden"
    >
      <nav v-if="!isAuthPage" :aria-label="t('nav.menu')" class="flex flex-col">
        <NuxtLink
          v-for="link in links"
          :key="link.to"
          :to="link.to"
          class="border-t border-default py-3 text-lg font-medium"
          >{{ link.label }}</NuxtLink
        >
        <NuxtLink
          :to="isSignedIn ? '/dashboard' : '/login'"
          class="border-t border-default py-3 text-lg font-medium"
          >{{ isSignedIn ? t('nav.dashboard') : t('nav.sign_in') }}</NuxtLink
        >
        <NuxtLink
          v-if="!isSignedIn"
          to="/join"
          class="border-t border-default py-3 text-lg font-semibold text-primary"
          >{{ t('nav.get_started') }}</NuxtLink
        >
      </nav>
      <div class="flex items-center justify-between border-t border-default pt-3">
        <LanguageSwitcher class="-ms-2" />
        <ColorModeButton />
      </div>
    </div>
  </header>
</template>
