<template>
  <div>
    <SharePageState v-if="pending" loading :message="t('profile_loading')" />
    <SharePageState v-else-if="error || !profile" :message="t('profile_unavailable_description')" />

    <template v-else>
      <SharePageHeader
        :byline="byline"
        :image="sharedData?.user?.image || null"
        :name="sharedData?.user?.name || t('common_user')"
        :title="
          profile.analysisJson?.title ||
          (isReport ? reportText('default_title') : t('profile_title'))
        "
      >
        <span>{{ t('profile_generated', { date: formatDate(profile.createdAt) }) }}</span>
      </SharePageHeader>

      <div class="public-wrap py-6 lg:py-10">
        <div v-if="hasReportBody" class="mx-auto max-w-3xl space-y-4 sm:space-y-6">
          <div
            v-if="profile.analysisJson.executive_summary"
            class="rounded-xl border border-default bg-default p-4 sm:p-6"
          >
            <h2 class="text-lg font-semibold text-highlighted">
              {{ t('profile_executive_summary') }}
            </h2>
            <p class="mt-3 text-lg leading-relaxed text-highlighted">
              {{ profile.analysisJson.executive_summary }}
            </p>
          </div>
          <ReportBody
            :analysis="profile.analysisJson"
            :distance-units="sharedData.user?.distanceUnits"
          />
        </div>
        <article
          v-else-if="profile.markdown && (isReport || !profile.analysisJson)"
          class="mx-auto max-w-3xl rounded-xl border border-default bg-default p-4 sm:p-8"
        >
          <PublicRichText :text="profile.markdown" />
        </article>
        <div v-else class="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
          <div class="space-y-6 lg:col-span-2">
            <div
              v-if="profile.analysisJson?.executive_summary"
              class="rounded-xl border border-default bg-default p-4 sm:p-6"
            >
              <h2 class="text-lg font-semibold text-highlighted">
                {{ t('profile_executive_summary') }}
              </h2>
              <p class="mt-3 text-lg leading-relaxed text-highlighted">
                {{ profile.analysisJson.executive_summary }}
              </p>
            </div>

            <div
              v-if="profile.analysisJson?.training_characteristics"
              class="rounded-xl border border-default bg-default p-4 sm:p-6"
            >
              <h2 class="text-lg font-semibold text-highlighted">
                {{ t('profile_training_characteristics') }}
              </h2>
              <p class="mt-3 leading-relaxed text-toned">
                {{ profile.analysisJson.training_characteristics.training_style }}
              </p>
              <div class="mt-4 grid grid-cols-1 gap-6 border-t border-default pt-4 md:grid-cols-2">
                <div>
                  <h3 class="text-base font-semibold text-highlighted">
                    {{ t('profile_strengths') }}
                  </h3>
                  <ul class="mt-2 space-y-1.5">
                    <li
                      v-for="(entry, idx) in profile.analysisJson.training_characteristics
                        .strengths"
                      :key="idx"
                      class="flex items-start gap-2 text-sm text-toned"
                    >
                      <UIcon name="i-ph-check-bold" class="mt-0.5 size-4 shrink-0 text-success" />
                      <span>{{ entry }}</span>
                    </li>
                  </ul>
                </div>
                <div>
                  <h3 class="text-base font-semibold text-highlighted">
                    {{ t('profile_development_areas') }}
                  </h3>
                  <ul class="mt-2 space-y-1.5">
                    <li
                      v-for="(entry, idx) in profile.analysisJson.training_characteristics
                        .areas_for_development"
                      :key="idx"
                      class="flex items-start gap-2 text-sm text-toned"
                    >
                      <UIcon
                        name="i-ph-trend-up-bold"
                        class="mt-0.5 size-4 shrink-0 text-warning"
                      />
                      <span>{{ entry }}</span>
                    </li>
                  </ul>
                </div>
              </div>
            </div>

            <div class="grid grid-cols-1 gap-6 empty:hidden md:grid-cols-2">
              <div
                v-if="profile.analysisJson?.recovery_profile"
                class="rounded-xl border border-default bg-default p-4 sm:p-6"
              >
                <h2 class="text-lg font-semibold text-highlighted mb-4">
                  {{ t('profile_recovery_profile') }}
                </h2>
                <div class="space-y-4">
                  <div v-if="profile.analysisJson.recovery_profile.recovery_pattern">
                    <h3 class="text-xs font-medium text-muted">
                      {{ t('profile_recovery_pattern') }}
                    </h3>
                    <p class="mt-1 text-sm text-default">
                      {{ profile.analysisJson.recovery_profile.recovery_pattern }}
                    </p>
                  </div>
                  <div v-if="profile.analysisJson.recovery_profile.hrv_trend">
                    <h3 class="text-xs font-medium text-muted">{{ t('profile_hrv_trend') }}</h3>
                    <p class="mt-1 text-sm text-default">
                      {{ profile.analysisJson.recovery_profile.hrv_trend }}
                    </p>
                  </div>
                  <ul
                    v-if="profile.analysisJson.recovery_profile.key_observations?.length"
                    class="list-disc space-y-1.5 border-t border-default pl-5 pt-3 text-sm text-toned"
                  >
                    <li
                      v-for="(obs, idx) in profile.analysisJson.recovery_profile.key_observations"
                      :key="idx"
                    >
                      {{ obs }}
                    </li>
                  </ul>
                </div>
              </div>

              <div
                v-if="profile.analysisJson?.nutrition_profile"
                class="rounded-xl border border-default bg-default p-4 sm:p-6"
              >
                <h2 class="text-lg font-semibold text-highlighted mb-4">
                  {{ t('profile_nutrition_profile') }}
                </h2>
                <div class="space-y-4">
                  <div v-if="profile.analysisJson.nutrition_profile.nutrition_pattern">
                    <h3 class="text-xs font-medium text-muted">{{ t('profile_pattern') }}</h3>
                    <p class="mt-1 text-sm text-default">
                      {{ profile.analysisJson.nutrition_profile.nutrition_pattern }}
                    </p>
                  </div>
                  <div v-if="profile.analysisJson.nutrition_profile.caloric_balance">
                    <h3 class="text-xs font-medium text-muted">
                      {{ t('profile_caloric_balance') }}
                    </h3>
                    <p class="mt-1 text-sm text-default">
                      {{ profile.analysisJson.nutrition_profile.caloric_balance }}
                    </p>
                  </div>
                  <div v-if="profile.analysisJson.nutrition_profile.macro_distribution">
                    <h3 class="text-xs font-medium text-muted">
                      {{ t('profile_macro_distribution') }}
                    </h3>
                    <p class="mt-1 text-sm text-default">
                      {{ profile.analysisJson.nutrition_profile.macro_distribution }}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div
              v-if="profile.analysisJson?.planning_context"
              class="rounded-xl border border-default bg-default p-4 sm:p-6"
            >
              <h2 class="text-lg font-semibold text-highlighted mb-4">
                {{ t('profile_planning_context') }}
              </h2>
              <h3 class="text-xs font-medium text-muted">{{ t('profile_current_focus') }}</h3>
              <p class="mt-1 text-default">
                {{ profile.analysisJson.planning_context.current_focus }}
              </p>
              <div class="mt-4 grid grid-cols-1 gap-6 border-t border-default pt-4 md:grid-cols-2">
                <div v-if="profile.analysisJson.planning_context.limitations?.length">
                  <h3 class="text-sm font-semibold text-highlighted">
                    {{ t('profile_limitations') }}
                  </h3>
                  <ul class="mt-2 list-disc space-y-1 pl-5 text-sm text-toned">
                    <li
                      v-for="limit in profile.analysisJson.planning_context.limitations"
                      :key="limit"
                    >
                      {{ limit }}
                    </li>
                  </ul>
                </div>
                <div v-if="profile.analysisJson.planning_context.opportunities?.length">
                  <h3 class="text-sm font-semibold text-highlighted">
                    {{ t('profile_opportunities') }}
                  </h3>
                  <ul class="mt-2 list-disc space-y-1 pl-5 text-sm text-toned">
                    <li
                      v-for="opp in profile.analysisJson.planning_context.opportunities"
                      :key="opp"
                    >
                      {{ opp }}
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          </div>

          <div class="space-y-6">
            <div
              v-if="profile.analysisJson?.current_fitness"
              class="rounded-xl border border-default bg-default p-4 sm:p-6"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="text-lg font-semibold text-highlighted">
                  {{ t('profile_current_fitness') }}
                </h2>
                <UBadge
                  :color="getStatusBadgeColor(profile.analysisJson.current_fitness.status) as any"
                  variant="subtle"
                >
                  {{ profile.analysisJson.current_fitness.status_label }}
                </UBadge>
              </div>
              <ul class="mt-3 list-disc space-y-1.5 pl-5 text-sm text-toned">
                <li
                  v-for="(point, idx) in profile.analysisJson.current_fitness.key_points"
                  :key="idx"
                >
                  {{ point }}
                </li>
              </ul>
            </div>

            <div
              v-if="profile.analysisJson?.recent_performance"
              class="rounded-xl border border-default bg-default p-4 sm:p-6"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="text-lg font-semibold text-highlighted">
                  {{ t('profile_recent_performance') }}
                </h2>
                <UBadge
                  :color="getTrendBadgeColor(profile.analysisJson.recent_performance.trend) as any"
                  variant="subtle"
                >
                  {{ formatTrend(profile.analysisJson.recent_performance.trend) }}
                </UBadge>
              </div>
              <template v-if="profile.analysisJson.recent_performance.notable_workouts?.length">
                <h3 class="mt-4 text-xs font-medium text-muted">
                  {{ t('profile_notable_workouts') }}
                </h3>
                <ul class="mt-1 divide-y divide-default">
                  <li
                    v-for="workout in profile.analysisJson.recent_performance.notable_workouts"
                    :key="workout.date"
                    class="py-3"
                  >
                    <div class="flex items-baseline justify-between gap-3">
                      <span class="text-sm font-medium text-highlighted">{{ workout.title }}</span>
                      <span class="shrink-0 text-xs text-muted">
                        {{ formatShortDate(workout.date) }}
                      </span>
                    </div>
                    <p class="mt-1 text-sm text-muted">{{ workout.key_insight }}</p>
                  </li>
                </ul>
              </template>
            </div>

            <div
              v-if="profile.analysisJson?.recommendations_summary?.action_items?.length"
              class="rounded-xl border border-default bg-default p-4 sm:p-6"
            >
              <h2 class="flex items-center gap-2 text-lg font-semibold text-highlighted">
                <UIcon name="i-ph-sparkle-bold" class="size-5 text-primary" />
                {{ t('profile_coaching_insights') }}
              </h2>
              <ul class="mt-2 divide-y divide-default">
                <li
                  v-for="(item, idx) in profile.analysisJson.recommendations_summary.action_items"
                  :key="idx"
                  class="py-3"
                >
                  <UBadge
                    :color="getPriorityBadgeColor(item.priority) as any"
                    size="sm"
                    variant="subtle"
                  >
                    {{ upperFirst(formatPriority(item.priority)) }}
                  </UBadge>
                  <p class="mt-1 text-sm text-default">{{ item.action }}</p>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { cutAtCharacters } from '#shared/truncate-text'
  import { serializeJsonLd } from '~/utils/publicRichText'

  const { t } = useTranslate('share')
  const { t: reportText } = useTranslate('report')
  const { formatLocalizedDate } = useLocalizedDate()

  const route = useRoute()
  const token = computed(() => String(route.params.token || ''))

  const { timezone } = useFormat()

  const formatDate = (date: string | Date) =>
    date
      ? formatLocalizedDate(date, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          timeZone: timezone.value
        })
      : ''
  const formatShortDate = (date: string | Date) =>
    date
      ? formatLocalizedDate(date, { month: 'short', day: 'numeric', timeZone: timezone.value })
      : ''

  const {
    data: sharedData,
    pending,
    error
  } = (await useAsyncData<any>(
    () => `share-resource-profile-${token.value}`,
    () => ($fetch as any)(`/api/share/${token.value}`),
    { watch: [token] }
  )) as any

  const isReport = computed(
    () =>
      sharedData.value?.resourceType === 'REPORT' &&
      sharedData.value.data?.type !== 'ATHLETE_PROFILE'
  )
  /** A report with sections reads like on its own page. */
  const hasReportBody = computed(
    () =>
      isReport.value &&
      Boolean(
        profile.value?.analysisJson?.sections?.length ||
        profile.value?.analysisJson?.recommendations?.length
      )
  )
  const byline = computed(() => {
    const name = sharedData.value?.user?.name || t.value('common_default_user')
    return isReport.value ? name : t.value('profile_owner', { name })
  })
  const profile = computed(() => {
    if (
      sharedData.value?.resourceType === 'REPORT' ||
      sharedData.value?.resourceType === 'ATHLETE_PROFILE'
    ) {
      return sharedData.value.data
    }
    return null
  })

  if (import.meta.server && (!profile.value || error.value)) {
    const event = useRequestEvent()
    if (event) setResponseStatus(event, error.value?.statusCode ?? 404)
  }

  const reportTitle = computed(
    () => profile.value?.analysisJson?.title || reportText.value('default_title')
  )
  const pageTitle = computed(() =>
    isReport.value
      ? `${reportTitle.value} | Coach Watts`
      : profile.value
        ? `${t.value('profile_owner', { name: sharedData.value?.user?.name || t.value('profile_athlete') })} | Coach Watts`
        : `${t.value('profile_meta_title_fallback')} | Coach Watts`
  )
  const pageDescription = computed(() => {
    if (profile.value?.analysisJson?.executive_summary) {
      return cutAtCharacters(profile.value.analysisJson.executive_summary, 160)
    }
    return t.value('profile_meta_description')
  })

  useHead({
    title: () =>
      isReport.value
        ? reportTitle.value
        : profile.value
          ? t.value('profile_owner', {
              name: sharedData.value?.user?.name || t.value('profile_athlete')
            })
          : t.value('profile_meta_title_fallback'),
    meta: [
      { name: 'description', content: pageDescription },
      { property: 'og:title', content: pageTitle },
      { property: 'og:description', content: pageDescription },
      { property: 'og:type', content: 'profile' },
      { name: 'twitter:title', content: pageTitle },
      { name: 'twitter:description', content: pageDescription }
    ],
    script: [
      {
        type: 'application/ld+json',
        innerHTML: computed(() =>
          serializeJsonLd({
            '@context': 'https://schema.org',
            '@type': 'ProfilePage',
            mainEntity: {
              '@type': 'Person',
              name: sharedData.value?.user?.name || t.value('profile_athlete'),
              image: sharedData.value?.user?.image,
              description: pageDescription.value
            }
          })
        )
      }
    ]
  })

  const getStatusBadgeColor = (status: string) => {
    const colors: Record<string, string> = {
      excellent: 'success',
      good: 'info',
      moderate: 'warning',
      developing: 'info',
      recovering: 'warning'
    }
    return colors[status] || 'neutral'
  }

  const getTrendBadgeColor = (trend: string) => {
    const colors: Record<string, string> = {
      improving: 'success',
      stable: 'info',
      declining: 'warning',
      variable: 'neutral'
    }
    return colors[trend] || 'neutral'
  }

  const getPriorityBadgeColor = (priority: string) => {
    const colors: Record<string, string> = {
      high: 'error',
      medium: 'warning',
      low: 'success'
    }
    return colors[priority] || 'neutral'
  }

  const formatTrend = (trend: string) => {
    if (!trend) return ''
    if (['improving', 'stable', 'declining', 'variable'].includes(trend)) {
      return t.value(`profile_trend_${trend}`)
    }
    return trend.charAt(0).toUpperCase() + trend.slice(1)
  }

  const formatPriority = (priority: string) =>
    ['high', 'medium', 'low'].includes(priority)
      ? t.value(`profile_priority_${priority}`)
      : priority

  definePageMeta({
    layout: 'share'
  })
</script>
