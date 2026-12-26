<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('common')

  // We disable the automatic layout to use NuxtLayout component for multi-slot support
  definePageMeta({
    layout: false
  })

  const route = useRoute()
  const docPath = computed(() => route.path.replace(/\/$/, '') || '/')

  const { data: page } = await useAsyncData(
    () => `doc:${docPath.value}`,
    () => queryCollection('content').path(docPath.value).first(),
    { watch: [docPath] }
  )

  // Leaving the docs changes the route before this page is gone; that isn't a missing page.
  if (!page.value && docPath.value.startsWith('/documentation/')) {
    throw createError({ statusCode: 404, statusMessage: 'Page not found', fatal: true })
  }

  watch([page, docPath], ([nextPage, nextPath]) => {
    if (!nextPage && nextPath.startsWith('/documentation/')) {
      showError({ statusCode: 404, statusMessage: 'Page not found' })
    }
  })

  useSeoMeta({
    title: () => page.value?.title,
    description: () => page.value?.description
  })

  function scrollToTop() {
    if (import.meta.client) {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }
</script>

<template>
  <NuxtLayout name="docs">
    <div v-if="page" class="max-w-[75ch]">
      <!-- Breadcrumbs -->
      <div class="mb-6">
        <UBreadcrumb
          :items="[{ label: t('docs_breadcrumb'), to: '/documentation' }, { label: page.title }]"
        />
      </div>

      <!-- Title & Description -->
      <header class="mb-10 border-b border-default pb-8">
        <h1 class="public-title-small">
          {{ page.title }}
        </h1>
        <p v-if="page.description" class="mt-3 text-lg text-muted">
          {{ page.description }}
        </p>
      </header>

      <!-- Main Body -->
      <div class="max-w-none">
        <ContentRenderer :value="page" />
      </div>

      <!-- Footer Pagination -->
      <div
        class="mt-16 flex flex-wrap items-center justify-between gap-2 border-t border-default pt-8"
      >
        <UButton
          to="/documentation"
          color="neutral"
          variant="ghost"
          icon="i-ph-arrow-left"
          class="min-h-11"
          >{{ t('docs_back_to_index') }}</UButton
        >

        <UButton
          variant="link"
          color="neutral"
          icon="i-ph-arrow-up"
          class="min-h-11"
          @click="
            () => {
              void scrollToTop()
            }
          "
          >{{ t('docs_back_to_top') }}</UButton
        >
      </div>
    </div>

    <template #toc>
      <DocsToc v-if="page?.body?.toc?.links?.length" :links="page.body.toc.links" />
    </template>
  </NuxtLayout>
</template>
