<template>
  <div>
    <section class="brand-surface bg-default">
      <div class="public-wrap py-10 lg:py-16">
        <h1 class="public-title">{{ t('header_title') }}</h1>
        <p class="public-lead mt-4">{{ t('header_description') }}</p>
      </div>
    </section>

    <section class="public-section">
      <div class="public-wrap">
        <article class="rounded-xl border border-default bg-default p-6 lg:p-10">
          <p class="text-sm font-medium text-muted">{{ t('featured_label') }}</p>
          <h2 class="mt-2 max-w-3xl text-2xl font-semibold text-highlighted lg:text-3xl">
            {{ t('featured_headline') }}
          </h2>
          <blockquote class="mt-4 max-w-[65ch] text-lg leading-relaxed">
            “{{ t('featured_quote') }}”
          </blockquote>
          <div class="mt-6 flex items-center gap-3">
            <UAvatar size="lg" :alt="t('featured_name')" />
            <div>
              <div class="font-semibold text-highlighted">{{ t('featured_name') }}</div>
              <div class="text-sm text-muted">{{ t('featured_role') }}</div>
            </div>
          </div>
        </article>

        <div class="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          <article
            v-for="story in stories"
            :key="story.name"
            class="rounded-xl border border-default bg-default p-6"
          >
            <div class="flex items-center gap-3">
              <UAvatar :alt="story.name" />
              <div>
                <div class="text-sm font-semibold text-highlighted">{{ story.name }}</div>
                <div class="text-sm text-muted">{{ story.type }}</div>
              </div>
            </div>
            <h3 class="mt-4 text-lg font-semibold text-highlighted">{{ story.title }}</h3>
            <p class="mt-2 leading-relaxed">“{{ story.quote }}”</p>
          </article>
        </div>
      </div>
    </section>

    <section class="public-section bg-default">
      <div class="public-wrap">
        <h2 class="public-heading">{{ t('cta_title') }}</h2>
        <p class="public-lead mt-4">{{ t('cta_description') }}</p>
        <UButton to="/join" size="xl" class="mt-6">{{ t('cta_button') }}</UButton>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  definePageMeta({
    layout: 'public',
    auth: false
  })

  const { t } = useTranslate('stories')

  useHead(
    computed(() => ({
      title: t.value('meta_title'),
      meta: [{ name: 'description', content: t.value('meta_description') }]
    }))
  )

  const stories = computed(() => [
    {
      name: 'Jonas Keller',
      type: t.value('s1_type'),
      title: t.value('s1_title'),
      quote: t.value('s1_quote')
    },
    {
      name: 'Elena Ruiz',
      type: t.value('s2_type'),
      title: t.value('s2_title'),
      quote: t.value('s2_quote')
    },
    {
      name: 'Marcus Hale',
      type: t.value('s3_type'),
      title: t.value('s3_title'),
      quote: t.value('s3_quote')
    },
    {
      name: 'Priya Nair',
      type: t.value('s4_type'),
      title: t.value('s4_title'),
      quote: t.value('s4_quote')
    },
    {
      name: 'Tomás Álvarez',
      type: t.value('s5_type'),
      title: t.value('s5_title'),
      quote: t.value('s5_quote')
    },
    {
      name: 'Aisha Rahman',
      type: t.value('s6_type'),
      title: t.value('s6_title'),
      quote: t.value('s6_quote')
    }
  ])
</script>
