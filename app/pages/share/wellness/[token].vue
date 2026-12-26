<template>
  <div>
    <SharePageState v-if="loading" loading :message="t('wellness_loading')" />
    <SharePageState v-else-if="error" :message="error" />

    <template v-else-if="wellness">
      <SharePageHeader
        :byline="t('wellness_shared_by', { name: user?.name || t('common_default_user') })"
        :image="user?.image || null"
        :name="user?.name || t('common_user')"
        :title="t('wellness_title')"
      >
        <span>{{ formatDate(wellness.date) }}</span>
      </SharePageHeader>

      <div class="public-wrap space-y-6 py-6 lg:py-10">
        <div class="space-y-3">
          <UiDataAttribution v-if="wellness.garminCredit" provider="garmin" mode="minimal" />
          <div class="grid grid-cols-2 gap-4 md:grid-cols-4">
            <UiStatCard
              v-if="wellness.recoveryScore != null"
              :label="t('wellness_recovery_score')"
              :value="`${wellness.recoveryScore}%`"
            />
            <UiStatCard
              v-if="wellness.readiness != null"
              :label="t('wellness_readiness')"
              :value="formatReadiness(wellness.readiness, wellness)"
            />
            <UiStatCard
              v-if="wellness.sleepHours"
              :label="t('wellness_sleep_duration')"
              :value="`${formatNumber(wellness.sleepHours, 1)} h`"
            />
            <UiStatCard
              v-if="wellness.hrv"
              label="HRV (rMSSD)"
              :value="formatNumber(wellness.hrv)"
              unit="ms"
            />
          </div>
        </div>

        <div
          v-if="wellness.aiAnalysisJson"
          class="rounded-xl border border-default bg-default p-4 sm:p-6 space-y-6"
        >
          <div>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="flex items-center gap-2 text-lg font-semibold text-highlighted">
                <UIcon name="i-ph-sparkle-bold" class="size-5 text-primary" />
                {{ t('workout_ai_analysis') }}
              </h2>
              <UBadge
                v-if="wellness.aiAnalysisJson.status"
                :color="getStatusColor(wellness.aiAnalysisJson.status)"
                variant="subtle"
              >
                {{ enumLabel(wellness.aiAnalysisJson.status) }}
              </UBadge>
            </div>
            <p class="mt-3 max-w-3xl text-lg leading-relaxed text-highlighted">
              {{ wellness.aiAnalysisJson.executive_summary }}
            </p>
          </div>

          <div
            v-if="wellness.aiAnalysisJson.sections"
            class="grid grid-cols-1 gap-x-10 gap-y-6 border-t border-default pt-6 md:grid-cols-2"
          >
            <section v-for="(section, index) in wellness.aiAnalysisJson.sections" :key="index">
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="text-base font-semibold text-highlighted">{{ section.title }}</h3>
                <UBadge
                  v-if="section.status || section.type"
                  :color="getStatusColor(section.status || section.type)"
                  variant="subtle"
                  size="sm"
                >
                  {{ enumLabel(section.status || section.type) }}
                </UBadge>
              </div>
              <ul
                v-if="section.analysis_points?.length"
                class="mt-2 list-disc space-y-1.5 pl-5 text-sm text-toned"
              >
                <li v-for="(point, pIndex) in section.analysis_points" :key="pIndex">
                  {{ point }}
                </li>
              </ul>
              <p v-else class="mt-2 text-sm text-toned">{{ section.content }}</p>
            </section>
          </div>
        </div>

        <div class="rounded-xl border border-default bg-default p-4 sm:p-6">
          <h2 class="text-lg font-semibold text-highlighted mb-2">
            {{ t('wellness_biometrics') }}
          </h2>
          <div class="grid grid-cols-1 gap-x-8 md:grid-cols-2 lg:grid-cols-3">
            <!-- Heart Rate -->
            <WellnessMetricRow
              v-if="wellness.restingHr"
              :label="t('wellness_resting_hr')"
              :value="`${wellness.restingHr} bpm`"
            />
            <WellnessMetricRow
              v-if="wellness.avgSleepingHr"
              :label="t('wellness_sleeping_hr')"
              :value="`${wellness.avgSleepingHr} bpm`"
            />
            <WellnessMetricRow
              v-if="wellness.hrv"
              label="HRV (rMSSD)"
              :value="`${formatNumber(wellness.hrv)} ms`"
            />
            <WellnessMetricRow
              v-if="wellness.hrvSdnn"
              label="HRV SDNN"
              :value="`${formatNumber(wellness.hrvSdnn)} ms`"
            />
            <WellnessMetricRow
              v-if="wellness.spO2"
              :label="t('wellness_spo2')"
              :value="`${formatNumber(wellness.spO2, 1)}%`"
            />

            <!-- Sleep -->
            <WellnessMetricRow
              v-if="wellness.sleepHours"
              :label="t('wellness_sleep_duration')"
              :value="`${formatNumber(wellness.sleepHours, 1)} h`"
            />
            <WellnessMetricRow
              v-if="wellness.sleepScore"
              :label="t('wellness_sleep_score')"
              :value="`${wellness.sleepScore}%`"
            />
            <WellnessMetricRow
              v-if="wellness.sleepQuality"
              :label="t('wellness_sleep_quality')"
              :value="formatSleepQuality(wellness.sleepQuality)"
            />

            <!-- Physical -->
            <WellnessMetricRow
              v-if="wellness.weight"
              :label="t('wellness_weight')"
              :value="formatWeight(wellness.weight, true, user?.weightUnits)"
            />
            <WellnessMetricRow
              v-if="wellness.ctl"
              :label="t('wellness_ctl')"
              :value="formatNumber(wellness.ctl, 1)"
            />
            <WellnessMetricRow
              v-if="wellness.atl"
              :label="t('wellness_atl')"
              :value="formatNumber(wellness.atl, 1)"
            />

            <!-- Subjective -->
            <WellnessMetricRow
              v-if="wellness.soreness"
              :label="t('wellness_soreness')"
              :value="`${wellness.soreness}/10`"
            />
            <WellnessMetricRow
              v-if="wellness.fatigue"
              :label="t('wellness_fatigue')"
              :value="`${wellness.fatigue}/10`"
            />
            <WellnessMetricRow
              v-if="wellness.stress"
              :label="t('wellness_stress')"
              :value="`${normalizedStress}/10`"
            />
            <WellnessMetricRow
              v-if="wellness.mood"
              :label="t('wellness_mood')"
              :value="`${wellness.mood}/10`"
            />
            <WellnessMetricRow
              v-if="wellness.motivation"
              :label="t('wellness_motivation')"
              :value="`${wellness.motivation}/10`"
            />
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
  import { formatReadiness } from '#shared/readiness'
  import { formatSleepQuality } from '#shared/sleep-quality'
  import { useTranslate } from '@tolgee/vue'
  import { normalizeStressScore } from '~/utils/wellness'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('share')
  const { formatLocalizedDate } = useLocalizedDate()
  const { enumLabel } = useEnumLabel()

  const { formatWeight } = useFormat()

  // Public share page - accessible to everyone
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
    () => `share-resource-wellness-${token.value}`,
    async () => {
      const resource = await ($fetch as any)(`/api/share/${token.value}`)
      if (resource?.resourceType !== 'WELLNESS') throw createError({ statusCode: 404 })
      return resource
    },
    { watch: [token] }
  )) as any

  if (import.meta.server && (!shareData.value?.data || fetchError.value)) {
    const event = useRequestEvent()
    if (event) setResponseStatus(event, fetchError.value?.statusCode ?? 404)
  }

  const wellness = computed(() => shareData.value?.data)
  const user = computed(() => shareData.value?.user)
  const normalizedStress = computed(() => normalizeStressScore(wellness.value?.stress))

  const error = computed(() => {
    if (fetchError.value) {
      return serverError(fetchError.value) || t.value('wellness_load_failed')
    }
    return null
  })

  // Formatters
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

  function getStatusColor(status: string) {
    const normalized = (status || '').toLowerCase()
    if (normalized === 'optimal' || normalized === 'ready') return 'success'
    if (normalized === 'good') return 'info'
    if (normalized === 'caution') return 'warning'
    if (normalized === 'attention' || normalized === 'rest_required' || normalized === 'rest')
      return 'error'
    return 'neutral'
  }

  const pageTitle = computed(() =>
    wellness.value
      ? `${t.value('wellness_meta_title', { date: formatDate(wellness.value.date) })} | Coach Watts`
      : `${t.value('wellness_meta_title_fallback')} | Coach Watts`
  )
  const pageDescription = computed(() => t.value('wellness_meta_description'))

  useHead({
    title: () =>
      wellness.value
        ? t.value('wellness_meta_title', { date: formatDate(wellness.value.date) })
        : t.value('wellness_meta_title_fallback'),
    meta: [
      { name: 'description', content: pageDescription },
      { property: 'og:title', content: pageTitle },
      { property: 'og:description', content: pageDescription },
      { property: 'og:type', content: 'article' },
      { property: 'article:published_time', content: computed(() => wellness.value?.date) },
      { name: 'twitter:title', content: pageTitle },
      { name: 'twitter:description', content: pageDescription }
    ]
  })
</script>
