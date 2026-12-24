<template>
  <div class="py-14 sm:py-20">
    <UContainer>
      <header class="max-w-2xl">
        <h1
          class="font-athletic text-4xl font-bold uppercase tracking-tight text-white sm:text-5xl"
        >
          {{ t('header_title') }}
        </h1>
        <p class="mt-5 text-lg text-gray-400">{{ t('header_description') }}</p>
      </header>

      <p v-if="!releases?.length" class="mt-12 text-gray-400">{{ t('empty') }}</p>

      <template v-else>
        <nav
          class="mt-10 flex flex-wrap gap-x-5 gap-y-2 text-sm text-gray-400"
          :aria-label="t('months_label')"
        >
          <a
            v-for="month in months"
            :key="month.anchor"
            :href="`#${month.anchor}`"
            class="underline decoration-white/20 underline-offset-4 transition-colors hover:text-white"
            >{{ month.label }}</a
          >
        </nav>

        <article
          v-for="release in releases"
          :id="release.version"
          :key="release.version"
          :aria-labelledby="`${release.version}-title`"
          class="mt-12 grid scroll-mt-8 gap-x-12 gap-y-4 border-t border-white/10 pt-12 lg:grid-cols-[13rem_minmax(0,1fr)]"
        >
          <div class="text-sm text-gray-400">
            <div class="lg:sticky lg:top-8">
              <time v-if="release.date" :datetime="release.date" class="block text-gray-200">
                {{ formatDate(release.date, { day: 'numeric', month: 'long', year: 'numeric' }) }}
              </time>
              <a :href="`#${release.version}`" class="mt-1 inline-block hover:text-white">{{
                release.version
              }}</a>
            </div>
          </div>

          <!-- The notes themselves are only written in English. -->
          <div class="max-w-2xl" lang="en">
            <h2
              :id="`${release.version}-title`"
              class="text-2xl font-semibold tracking-tight text-white"
            >
              {{ release.title || release.version }}
            </h2>
            <MDC :value="release.content" :cache-key="release.version" class="mt-4" />
          </div>
        </article>
      </template>
    </UContainer>
  </div>
</template>

<script setup lang="ts">
  import { useTolgee, useTranslate } from '@tolgee/vue'

  definePageMeta({
    layout: 'home',
    colorMode: 'dark',
    auth: false
  })

  const { t } = useTranslate('changelog')
  const tolgee = useTolgee(['language'])

  const { data: releases } = await useFetch('/api/releases')

  /** Release dates have no time, so they must not move with the reader's time zone. */
  function formatDate(date: string, options: Intl.DateTimeFormatOptions) {
    return new Date(date).toLocaleDateString(tolgee.value.getLanguage() || 'en', {
      ...options,
      timeZone: 'UTC'
    })
  }

  /** One link per month, to the newest release of that month. */
  const months = computed(() => {
    const anchors = new Map<string, { anchor: string; label: string }>()
    for (const { date, version } of releases.value ?? []) {
      const month = date?.slice(0, 7)
      if (!date || !month || anchors.has(month)) continue
      anchors.set(month, {
        anchor: version,
        label: formatDate(date, { month: 'long', year: 'numeric' })
      })
    }
    return [...anchors.values()]
  })

  useHead(
    computed(() => ({
      title: t.value('meta_title'),
      meta: [{ name: 'description', content: t.value('meta_description') }]
    }))
  )
</script>
