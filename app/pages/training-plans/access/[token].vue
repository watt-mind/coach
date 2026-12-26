<template>
  <div>
    <section class="brand-surface bg-default">
      <div class="public-wrap py-10 lg:py-16">
        <USkeleton v-if="pending" class="h-28 rounded-xl" />
        <template v-else-if="!plan">
          <h1 class="public-title">{{ t('pp_access_unavailable') }}</h1>
          <p class="public-lead mt-4">{{ t('pp_access_unavailable_desc') }}</p>
        </template>
        <template v-else>
          <h1 class="public-title [overflow-wrap:anywhere]">{{ plan.name }}</h1>
          <p v-if="plan.publicDescription || plan.description" class="public-lead mt-4">
            {{ plan.publicDescription || plan.description }}
          </p>
          <p class="mt-4 text-muted">
            {{ t(plan.previewMode ? 'pp_access_note_preview' : 'pp_access_note') }}
          </p>
        </template>
      </div>
    </section>

    <section v-if="plan" class="public-section">
      <div class="public-wrap space-y-14">
        <p v-if="plan.previewMode && !plan.blocks.length" class="text-muted">
          {{ t('pp_access_preview_empty') }}
        </p>
        <div v-for="block in plan.blocks" :key="block.id">
          <h2 class="public-heading">{{ block.name }}</h2>
          <p class="mt-2 text-muted">
            {{ t('pp_weeks_count', { count: block.weeks.length }) }}
          </p>

          <div class="mt-6 space-y-4">
            <div
              v-for="week in block.weeks"
              :key="week.id"
              class="rounded-xl border border-default bg-default p-5"
            >
              <h3 class="text-lg font-semibold text-highlighted">
                {{ t('pp_week_number', { number: week.weekNumber }) }}
              </h3>
              <p v-if="week.focus" class="mt-1 max-w-[70ch] text-muted">{{ week.focus }}</p>
              <PublicPlanWeek :week="week" class="mt-4" />
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import PublicPlanWeek from '~/components/plans/PublicPlanWeek.vue'

  const { t } = useTranslate('public-coach')
  definePageMeta({
    layout: 'public'
  })

  const route = useRoute()
  const token = computed(() => String(route.params.token || ''))

  const { data, pending, error } = await useFetch(() => `/api/public/plans/access/${token.value}`, {
    watch: [token]
  })
  const plan = computed(() => (data.value as any)?.plan)

  if (import.meta.server && !plan.value) {
    const event = useRequestEvent()
    if (event) setResponseStatus(event, error.value?.statusCode ?? 404)
  }

  useSeoMeta({
    title: () => plan.value?.name || t.value('pp_access_unavailable'),
    description: () => t.value('pp_access_seo_desc'),
    robots: 'noindex, nofollow'
  })
</script>
