<script setup lang="ts">
  import type { NuxtError } from '#app'
  import { useTranslate } from '@tolgee/vue'
  import CookieConsent from '~/components/CookieConsent.vue'
  import PublicFooter from '~/components/layout/PublicFooter.vue'
  import PublicHeader from '~/components/layout/PublicHeader.vue'
  import PublicPageMissing from '~/components/public/PublicPageMissing.vue'
  import '~/assets/css/public.css'

  const props = defineProps<{ error: NuxtError }>()

  const { t } = useTranslate('common')
  const { language, uiLocale } = useInterfaceLanguage()
  const localePath = useLocalePath()

  const kind = computed(() => (props.error.statusCode === 404 ? 'missing' : 'failed'))

  // Nuxt shows this page instead of app.vue, so it needs its own head.
  useHead({
    title: () => `${t.value(`error_page_${kind.value}_title`)} - Coach Watts`,
    link: [{ rel: 'icon', href: '/favicon.ico' }],
    htmlAttrs: { lang: language }
  })

  const reload = () => window.location.reload()
</script>

<template>
  <UApp :locale="uiLocale">
    <div class="public-site flex min-h-screen flex-col overflow-x-clip bg-canvas text-default">
      <PublicHeader />
      <main id="main" class="brand-surface flex-grow bg-default">
        <PublicPageMissing
          :title="t(`error_page_${kind}_title`)"
          :text="t(`error_page_${kind}_text`)"
        >
          <UButton v-if="kind === 'failed'" size="xl" class="public-action" @click="reload">
            {{ t('error_page_reload') }}
          </UButton>
          <UButton
            :to="localePath('/')"
            size="xl"
            class="public-action"
            :color="kind === 'failed' ? 'neutral' : 'primary'"
            :variant="kind === 'failed' ? 'outline' : 'solid'"
          >
            {{ t('error_page_home') }}
          </UButton>
          <UButton to="/support" size="xl" class="public-action" color="neutral" variant="outline">
            {{ t('footer.support') }}
          </UButton>
        </PublicPageMissing>
      </main>
      <PublicFooter />
    </div>
    <CookieConsent />
  </UApp>
</template>
