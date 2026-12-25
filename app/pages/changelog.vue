<script setup lang="ts">
  import { useTolgee, useTranslate } from '@tolgee/vue'

  definePageMeta({
    layout: 'public',
    auth: false
  })

  const { t } = useTranslate('changelog')
  const tolgee = useTolgee(['language'])

  const {
    data: releases,
    error: releasesError,
    refresh: refreshReleases
  } = await useFetch('/api/releases')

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

<template>
  <div>
    <section class="brand-surface bg-default">
      <div class="public-wrap py-10 lg:py-16">
        <h1 class="public-title">{{ t('header_title') }}</h1>
        <p class="public-lead mt-4">{{ t('header_description') }}</p>
        <nav
          v-if="months.length"
          class="mt-6 flex flex-wrap gap-x-6"
          :aria-label="t('months_label')"
        >
          <a
            v-for="month in months"
            :key="month.anchor"
            :href="`#${month.anchor}`"
            class="inline-flex min-h-11 items-center text-toned underline underline-offset-4 hover:text-highlighted"
            >{{ month.label }}</a
          >
        </nav>
      </div>
    </section>

    <section class="bg-default">
      <div class="public-wrap py-10 lg:py-16">
        <div v-if="releasesError" class="space-y-4">
          <p class="text-lg font-semibold text-highlighted">
            {{ $t({ key: 'error_page_failed_title', ns: 'common' }) }}
          </p>
          <p class="text-muted">{{ $t({ key: 'please_try_again', ns: 'common' }) }}</p>
          <UButton
            color="neutral"
            variant="outline"
            size="lg"
            class="min-h-11"
            @click="() => refreshReleases()"
          >
            {{ $t({ key: 'retry', ns: 'common' }) }}
          </UButton>
        </div>
        <p v-else-if="!releases?.length" class="text-lg text-muted">{{ t('empty') }}</p>

        <article
          v-for="release in releases"
          :id="release.version"
          :key="release.version"
          :aria-labelledby="`${release.version}-title`"
          class="grid scroll-mt-16 gap-x-12 gap-y-4 border-t border-default py-10 first:border-t-0 first:pt-0 lg:scroll-mt-[72px] lg:grid-cols-[13rem_minmax(0,1fr)] lg:py-12"
        >
          <div>
            <div class="lg:sticky lg:top-28">
              <time
                v-if="release.date"
                :datetime="release.date"
                class="block font-medium text-highlighted"
              >
                {{ formatDate(release.date, { day: 'numeric', month: 'long', year: 'numeric' }) }}
              </time>
              <a
                :href="`#${release.version}`"
                class="inline-flex min-h-11 items-center text-muted underline-offset-4 hover:underline"
                >{{ release.version }}</a
              >
            </div>
          </div>

          <div class="max-w-[65ch] min-w-0">
            <h2
              :id="`${release.version}-title`"
              lang="en"
              class="text-2xl font-semibold tracking-tight text-balance text-highlighted"
            >
              {{ release.title || release.version }}
            </h2>
            <ReleaseNoteContent :content="release.content" class="mt-4" />
          </div>
        </article>
      </div>
    </section>
  </div>
</template>
