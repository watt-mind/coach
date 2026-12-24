<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('common')

  // We disable the automatic layout to use NuxtLayout component for multi-slot support
  definePageMeta({
    layout: false,
    // The docs background is always dark. This forces the mode without changing the saved choice.
    colorMode: 'dark'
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

  useSeoMeta({
    title: page.value?.title,
    description: page.value?.description
  })

  function scrollToTop() {
    if (import.meta.client) {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }
</script>

<template>
  <NuxtLayout name="docs">
    <div v-if="page">
      <!-- Breadcrumbs -->
      <div class="mb-6">
        <UBreadcrumb
          :items="[{ label: t('docs_breadcrumb'), to: '/documentation' }, { label: page.title }]"
        />
      </div>

      <!-- Title & Description -->
      <header class="mb-12 border-b border-gray-100 dark:border-gray-900 pb-8">
        <h1 class="text-4xl font-extrabold text-gray-900 dark:text-white mb-4 tracking-tight">
          {{ page.title }}
        </h1>
        <p v-if="page.description" class="text-xl text-gray-500 dark:text-gray-400">
          {{ page.description }}
        </p>
      </header>

      <!-- Main Body -->
      <div class="max-w-none">
        <ContentRenderer :value="page" />
      </div>

      <!-- Footer Pagination -->
      <div
        class="mt-16 pt-8 border-t border-gray-200 dark:border-gray-800 flex justify-between items-center"
      >
        <UButton to="/documentation" color="neutral" variant="ghost" icon="i-ph-arrow-left-bold">{{
          t('docs_back_to_index')
        }}</UButton>

        <UButton
          variant="link"
          color="neutral"
          icon="i-ph-arrow-up-bold"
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
