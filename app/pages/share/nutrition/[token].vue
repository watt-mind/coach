<template>
  <div>
    <SharePageState v-if="loading" loading :message="t('nutrition_loading')" />
    <SharePageState v-else-if="error" :message="error" />

    <template v-else-if="nutrition">
      <SharePageHeader
        :byline="t('nutrition_shared_by', { name: user?.name || t('common_default_user') })"
        :image="user?.image || null"
        :name="user?.name || t('common_user')"
        :title="t('nutrition_title')"
      >
        <span>{{ formatDate(nutrition.date) }}</span>
      </SharePageHeader>

      <div class="public-wrap space-y-6 py-6 lg:py-10">
        <div class="grid grid-cols-2 gap-4 md:grid-cols-4">
          <UiStatCard
            v-if="nutrition.calories != null"
            :label="t('nutrition_calories')"
            :value="formatNumber(nutrition.calories)"
            unit="kcal"
          />
          <UiStatCard
            v-if="nutrition.protein != null"
            :label="t('nutrition_protein')"
            :value="Math.round(nutrition.protein)"
            unit="g"
          />
          <UiStatCard
            v-if="nutrition.carbs != null"
            :label="t('nutrition_carbs')"
            :value="Math.round(nutrition.carbs)"
            unit="g"
          />
          <UiStatCard
            v-if="nutrition.fat != null"
            :label="t('nutrition_fat')"
            :value="Math.round(nutrition.fat)"
            unit="g"
          />
        </div>

        <div
          v-if="nutrition.overallScore != null"
          class="rounded-xl border border-default bg-default p-4 sm:p-6"
        >
          <h2 class="text-lg font-semibold text-highlighted mb-4">{{ t('nutrition_scores') }}</h2>
          <div class="grid grid-cols-2 gap-4 md:grid-cols-4">
            <UiStatCard
              v-for="score in scores"
              :key="score.label"
              flat
              :label="score.label"
              :value="score.value"
              unit="/10"
            />
          </div>
        </div>

        <div
          v-if="analysis || nutrition.aiAnalysis"
          class="rounded-xl border border-default bg-default p-4 sm:p-6"
        >
          <h2 class="flex items-center gap-2 text-lg font-semibold text-highlighted">
            <UIcon name="i-ph-sparkle-bold" class="size-5 text-primary" />
            {{ t('nutrition_ai_analysis') }}
          </h2>
          <!-- The plain text is Markdown with English headings: only for days without the parts -->
          <div v-if="analysis" class="mt-3 max-w-3xl space-y-4">
            <p class="leading-relaxed text-toned">{{ analysis.executive_summary }}</p>
            <div v-for="section in analysis.sections" :key="section.title">
              <h3 class="text-sm font-semibold text-highlighted">{{ section.title }}</h3>
              <ul class="mt-1 list-disc space-y-1 pl-5 text-sm text-toned">
                <li v-for="point in section.analysis_points" :key="point">{{ point }}</li>
              </ul>
            </div>
            <div v-for="advice in analysis.recommendations" :key="advice.title">
              <h3 class="text-sm font-semibold text-highlighted">{{ advice.title }}</h3>
              <p class="mt-1 text-sm text-toned">{{ advice.description }}</p>
            </div>
            <div v-for="list in highlights" :key="list.title">
              <h3 class="text-sm font-semibold text-highlighted">{{ list.title }}</h3>
              <ul class="mt-1 list-disc space-y-1 pl-5 text-sm text-toned">
                <li v-for="point in list.points" :key="point">{{ point }}</li>
              </ul>
            </div>
          </div>
          <p v-else class="mt-3 max-w-3xl whitespace-pre-wrap leading-relaxed text-toned">
            {{ nutrition.aiAnalysis }}
          </p>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('share')
  const { formatLocalizedDate } = useLocalizedDate()

  definePageMeta({
    layout: 'share'
  })

  const route = useRoute()
  const token = computed(() => String(route.params.token || ''))

  const {
    data: shareData,
    pending: loading,
    error: fetchError
  } = (await useAsyncData<any>(
    () => `share-resource-nutrition-${token.value}`,
    async () => {
      const resource = await ($fetch as any)(`/api/share/${token.value}`)
      if (resource?.resourceType !== 'NUTRITION') throw createError({ statusCode: 404 })
      return resource
    },
    { watch: [token] }
  )) as any

  if (import.meta.server && (!shareData.value?.data || fetchError.value)) {
    const event = useRequestEvent()
    if (event) setResponseStatus(event, fetchError.value?.statusCode ?? 404)
  }

  const nutrition = computed(() => shareData.value?.data)
  const user = computed(() => shareData.value?.user)
  const analysis = computed(() => nutrition.value?.aiAnalysisJson ?? null)
  const highlights = computed(() =>
    [
      { title: t.value('workout_strengths'), points: analysis.value?.strengths },
      { title: t.value('workout_areas_improve'), points: analysis.value?.areas_for_improvement }
    ].filter((list) => list.points?.length)
  )

  const error = computed(() => {
    if (fetchError.value) {
      return serverError(fetchError.value) || t.value('nutrition_load_failed')
    }
    return null
  })

  const scores = computed(() =>
    [
      { label: t.value('nutrition_overall'), value: nutrition.value?.overallScore },
      { label: t.value('nutrition_macro_balance'), value: nutrition.value?.macroBalanceScore },
      { label: t.value('nutrition_quality'), value: nutrition.value?.qualityScore },
      { label: t.value('nutrition_hydration'), value: nutrition.value?.hydrationScore }
    ].filter((score) => score.value != null)
  )

  function formatDate(date: string | Date) {
    if (!date) return ''
    return formatLocalizedDate(date, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    })
  }

  const pageTitle = computed(() =>
    nutrition.value
      ? `${t.value('nutrition_meta_title', { date: formatDate(nutrition.value.date) })} | Coach Watts`
      : `${t.value('nutrition_meta_title_fallback')} | Coach Watts`
  )
  const pageDescription = computed(() => t.value('nutrition_meta_description'))

  useHead({
    title: () =>
      nutrition.value
        ? t.value('nutrition_meta_title', { date: formatDate(nutrition.value.date) })
        : t.value('nutrition_meta_title_fallback'),
    meta: [
      { name: 'description', content: pageDescription },
      { property: 'og:title', content: pageTitle },
      { property: 'og:description', content: pageDescription },
      { property: 'og:type', content: 'article' },
      { property: 'article:published_time', content: computed(() => nutrition.value?.date) },
      { name: 'twitter:title', content: pageTitle },
      { name: 'twitter:description', content: pageDescription }
    ]
  })
</script>
