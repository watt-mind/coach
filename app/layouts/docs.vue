<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import PublicHeader from '~/components/layout/PublicHeader.vue'
  import PublicFooter from '~/components/layout/PublicFooter.vue'
  import '~/assets/css/public.css'

  const { t } = useTranslate('common')
  const route = useRoute()

  const isMenuOpen = ref(false)
  watch(
    () => route.path,
    () => {
      isMenuOpen.value = false
    }
  )
</script>

<template>
  <div class="public-site docs flex min-h-screen flex-col overflow-x-clip bg-default text-default">
    <PublicHeader />

    <nav :aria-label="t('docs_breadcrumb')" class="border-b border-default">
      <div class="public-wrap flex min-h-14 flex-wrap items-center gap-x-4 py-1">
        <NuxtLink
          to="/documentation"
          class="inline-flex min-h-11 items-center font-semibold text-highlighted"
          >{{ t('docs_breadcrumb') }}</NuxtLink
        >
        <div class="ms-auto flex items-center gap-2">
          <DocsSearch />
          <UButton
            color="neutral"
            variant="outline"
            size="lg"
            class="min-h-11 lg:hidden"
            icon="i-ph-list"
            :aria-label="t('docs_breadcrumb')"
            :aria-expanded="isMenuOpen"
            @click="
              () => {
                isMenuOpen = true
              }
            "
          />
        </div>
      </div>
    </nav>

    <div
      class="public-wrap grid flex-grow grid-cols-1 content-start gap-x-8 lg:grid-cols-[200px_minmax(0,1fr)_180px] xl:grid-cols-[250px_minmax(0,1fr)_220px]"
    >
      <div class="hidden lg:block">
        <DocsAside />
      </div>

      <main id="main" class="min-w-0 py-8 lg:py-10">
        <slot />
      </main>

      <div class="hidden lg:block">
        <slot name="toc" />
      </div>
    </div>

    <PublicFooter />

    <USlideover
      v-model:open="isMenuOpen"
      side="left"
      :title="t('docs_breadcrumb')"
      :ui="{ content: 'public-site' }"
    >
      <template #body>
        <DocsAside drawer @select="isMenuOpen = false" />
      </template>
    </USlideover>
  </div>
</template>

<style scoped>
  .docs {
    --header-height: 4rem;
  }

  @media (min-width: 1024px) {
    .docs {
      --header-height: 72px;
    }
  }

  /* Headings reached by a link must clear the sticky header. */
  :deep(h2),
  :deep(h3) {
    scroll-margin-top: calc(var(--header-height) + 1rem);
  }
</style>
