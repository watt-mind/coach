<template>
  <div>
    <section class="brand-surface bg-default">
      <div class="public-wrap py-10 lg:py-16">
        <PublicBreadcrumbs v-if="crumbs.length" :items="crumbs" />
        <h1 class="public-title">{{ pageTitle() }}</h1>
        <p v-if="plans.length" class="public-lead mt-4">{{ t('public_catalog_subtitle') }}</p>
      </div>
    </section>

    <section class="public-section">
      <div class="public-wrap">
        <div v-if="error" class="max-w-xl">
          <h2 class="public-heading">{{ t('public_load_error') }}</h2>
          <UButton size="lg" class="public-action mt-6" @click="() => refresh()">{{
            t('public_try_again')
          }}</UButton>
          <UButton color="neutral" variant="ghost" @click="clearFilters">{{
            t('public_reset')
          }}</UButton>
        </div>

        <!-- Without a filter an empty list means that nothing is published, so filters are no use. -->
        <div v-else-if="!pending && !plans.length && !hasFilters" class="max-w-2xl">
          <h2 class="public-heading">{{ t('public_none_title') }}</h2>
          <p class="public-lead mt-4">{{ t('public_none_text') }}</p>
          <UButton :to="ownPlanPath" size="lg" class="public-action mt-6">{{
            t('public_none_action')
          }}</UButton>
        </div>

        <div v-else class="grid gap-6 xl:grid-cols-[288px_minmax(0,1fr)] xl:gap-10">
          <div class="xl:sticky xl:top-24 xl:self-start">
            <UButton
              color="neutral"
              variant="outline"
              size="lg"
              block
              class="min-h-11 xl:hidden"
              :aria-expanded="showFilters"
              aria-controls="plan-filters"
              @click="showFilters = !showFilters"
              >{{ t('architect_filters') }}</UButton
            >

            <form
              id="plan-filters"
              class="mt-3 grid gap-4 rounded-xl border border-default bg-default p-4 sm:grid-cols-2 sm:p-6 xl:mt-0 xl:grid xl:grid-cols-1"
              :class="{ hidden: !showFilters }"
              @submit.prevent="applyFilters"
            >
              <UFormField :label="t('public_search')" class="sm:col-span-2 xl:col-span-1">
                <UInput
                  v-model="filters.q"
                  :placeholder="t('public_search_placeholder')"
                  class="w-full"
                  :ui="field"
                />
              </UFormField>

              <UFormField v-if="filters.sport" :label="t('public_subtype')">
                <USelect
                  v-model="filters.subtype"
                  :items="subtypeItems"
                  :placeholder="t('public_all')"
                  class="w-full"
                  :ui="field"
                  @update:model-value="handleSubtypeChange"
                />
              </UFormField>

              <UFormField :label="t('public_skill_level')">
                <USelect
                  v-model="filters.skillLevel"
                  :items="skillLevelOptions"
                  :placeholder="t('public_all')"
                  class="w-full"
                  :ui="field"
                />
              </UFormField>

              <UFormField :label="t('public_length_weeks')">
                <UInput
                  v-model.number="filters.lengthWeeks"
                  type="number"
                  min="1"
                  max="52"
                  class="w-full"
                  :ui="field"
                />
              </UFormField>

              <UFormField :label="t('public_days_per_week')">
                <UInput
                  v-model.number="filters.daysPerWeek"
                  type="number"
                  min="1"
                  max="14"
                  class="w-full"
                  :ui="field"
                />
              </UFormField>

              <UFormField :label="t('public_weekly_volume')">
                <USelect
                  v-model="filters.weeklyVolumeBand"
                  :items="volumeBandOptions"
                  :placeholder="t('public_all')"
                  class="w-full"
                  :ui="field"
                />
              </UFormField>

              <UFormField :label="t('public_language')">
                <USelect
                  v-model="filters.language"
                  :items="languageOptions"
                  :placeholder="t('public_all')"
                  class="w-full"
                  :ui="field"
                />
              </UFormField>

              <UFormField :label="t('public_access')">
                <USelect
                  v-model="filters.accessState"
                  :items="accessStateOptions"
                  :placeholder="t('public_all')"
                  class="w-full"
                  :ui="field"
                />
              </UFormField>

              <UFormField :label="t('public_sort')">
                <USelect
                  v-model="filters.sort"
                  :items="sortOptions"
                  value-key="value"
                  label-key="label"
                  class="w-full"
                  :ui="field"
                />
              </UFormField>

              <div class="flex gap-2 sm:col-span-2 xl:col-span-1">
                <UButton type="submit" size="lg" class="min-h-11 flex-1 justify-center">{{
                  t('public_apply_filters')
                }}</UButton>
                <UButton
                  color="neutral"
                  variant="ghost"
                  size="lg"
                  class="min-h-11"
                  @click="clearFilters"
                  >{{ t('public_reset') }}</UButton
                >
              </div>
            </form>
          </div>

          <div class="min-w-0">
            <div class="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
              <div class="flex flex-wrap gap-2">
                <UButton
                  v-for="sport in sportOptions"
                  :key="sport.value"
                  size="lg"
                  color="neutral"
                  :variant="filters.sport === sport.value ? 'solid' : 'outline'"
                  :aria-pressed="filters.sport === sport.value"
                  class="min-h-11"
                  @click="selectSportChip(sport.value)"
                >
                  {{ sport.label }}
                </UButton>
              </div>
              <p class="text-sm text-muted" aria-live="polite">
                {{ pending ? '' : t('public_plan_count', { count: plans.length }) }}
              </p>
            </div>

            <div v-if="pending" class="space-y-4">
              <USkeleton v-for="i in 4" :key="i" class="h-52 w-full rounded-xl" />
            </div>

            <div
              v-else-if="!plans.length"
              class="rounded-xl border border-default bg-default p-4 sm:p-6"
            >
              <h2 class="text-xl font-semibold text-highlighted">
                {{ t('public_no_match_title') }}
              </h2>
              <p class="mt-2 text-muted">{{ t('public_no_match_text') }}</p>
              <UButton size="lg" class="public-action mt-5" @click="clearFilters">{{
                t('public_browse_all_plans')
              }}</UButton>
            </div>

            <div v-else class="space-y-4">
              <PublicPlanCard v-for="plan in plans" :key="plan.id" :plan="plan" />
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import PublicBreadcrumbs from '~/components/plans/PublicBreadcrumbs.vue'
  import PublicPlanCard from '~/components/plans/PublicPlanCard.vue'
  import {
    PLAN_ACCESS_STATE_OPTIONS,
    PLAN_LANGUAGE_OPTIONS,
    PLAN_SKILL_LEVEL_OPTIONS,
    PLAN_VOLUME_BAND_OPTIONS,
    PUBLIC_PLAN_SPORTS,
    buildTrainingPlansBrowsePath,
    getPublicSportBySegment,
    getPublicSubtypeLabel,
    getSportSubtypeOptions
  } from '#shared/public-plans'
  import { publicPlanLabel } from './publicPlanLabels'
  import type {
    PlanAccessState,
    PlanLanguage,
    PlanSkillLevel,
    PlanSport,
    PlanVolumeBand
  } from '#shared/public-plans'

  const { t } = useTranslate('plans')

  const props = defineProps<{
    overrideSport?: string
    overrideSubtype?: string
  }>()

  const route = useRoute()
  const router = useRouter()
  const siteOrigin = String(useRuntimeConfig().public.siteUrl || useRequestURL().origin).replace(
    /\/$/,
    ''
  )

  const sportSegment = computed(
    () => props.overrideSport || (route.params.sport as string | undefined) || ''
  )
  const subtypeSegment = computed(
    () => props.overrideSubtype || (route.params.subtype as string | undefined) || ''
  )
  const activeSportMeta = computed(() => getPublicSportBySegment(sportSegment.value))
  const activeSubtypeLabel = computed(() =>
    activeSportMeta.value
      ? getPublicSubtypeLabel(activeSportMeta.value.value, subtypeSegment.value)
      : null
  )

  const label = (group: string, value?: string | null) =>
    publicPlanLabel((key) => t.value(key), group, value)
  const toOptions = (group: string, values: readonly string[]) =>
    values.map((value) => ({ label: label(group, value), value }))

  const sportOptions = computed(() =>
    PUBLIC_PLAN_SPORTS.map((sport) => ({
      label: label('sport', sport.value),
      value: sport.value
    }))
  )
  const skillLevelOptions = computed(() => toOptions('option', PLAN_SKILL_LEVEL_OPTIONS))
  const volumeBandOptions = computed(() => toOptions('option', PLAN_VOLUME_BAND_OPTIONS))
  const accessStateOptions = computed(() =>
    toOptions(
      'option',
      PLAN_ACCESS_STATE_OPTIONS.filter((item) => item !== 'PRIVATE')
    )
  )
  const languageOptions = computed(() => toOptions('language', PLAN_LANGUAGE_OPTIONS))
  const sortOptions = computed(() =>
    ['featured', 'newest', 'shortest', 'longest', 'easiest', 'hardest'].map((value) => ({
      label: t.value(`public_sort_${value}`),
      value
    }))
  )

  const DEFAULT_SORT = 'featured'
  const showFilters = ref(false)
  const field = { base: 'min-h-11 xl:min-h-9' }

  function positiveInteger(value: unknown, max: number) {
    const number = Number(value)
    return Number.isInteger(number) && number > 0 && number <= max ? number : undefined
  }
  const routeFilters = computed<{
    q: string
    sport?: PlanSport
    subtype?: string
    skillLevel?: PlanSkillLevel
    language?: PlanLanguage
    daysPerWeek?: number
    lengthWeeks?: number
    weeklyVolumeBand?: PlanVolumeBand
    accessState?: Exclude<PlanAccessState, 'PRIVATE'>
    sort: string
  }>(() => ({
    q: (route.query.q as string) || '',
    sport: (activeSportMeta.value?.value as PlanSport) || undefined,
    subtype: activeSubtypeLabel.value || undefined,
    skillLevel: (route.query.skillLevel as PlanSkillLevel) || undefined,
    language: (route.query.language as PlanLanguage) || undefined,
    daysPerWeek: positiveInteger(route.query.daysPerWeek, 14),
    lengthWeeks: positiveInteger(route.query.lengthWeeks, 52),
    weeklyVolumeBand: (route.query.weeklyVolumeBand as PlanVolumeBand) || undefined,
    accessState: (route.query.accessState as Exclude<PlanAccessState, 'PRIVATE'>) || undefined,
    sort: (route.query.sort as string) || DEFAULT_SORT
  }))
  const filters = reactive({ ...routeFilters.value })

  const subtypeOptions = computed(() => {
    if (!filters.sport) return []
    return getSportSubtypeOptions(filters.sport)
  })

  const subtypeItems = computed(() =>
    subtypeOptions.value.map((value) => ({ label: label('subtype', value), value }))
  )

  const otherFilters = computed(() => ({
    sport: filters.sport,
    subtype: filters.subtype,
    skillLevel: filters.skillLevel,
    language: filters.language,
    daysPerWeek: positiveInteger(filters.daysPerWeek, 14),
    lengthWeeks: positiveInteger(filters.lengthWeeks, 52),
    weeklyVolumeBand: filters.weeklyVolumeBand,
    accessState: filters.accessState,
    sort: filters.sort
  }))
  const apiQuery = computed(() =>
    Object.fromEntries(
      Object.entries({ q: filters.q, ...otherFilters.value }).filter(
        ([, value]) => value !== '' && value !== undefined && value !== null
      )
    )
  )

  // Publish one complete query per change, even when Clear resets several fields.
  const requestQuery = shallowRef(apiQuery.value)
  watch(routeFilters, (values) => {
    Object.assign(filters, values)
    requestQuery.value = apiQuery.value
  })
  watch([apiQuery, otherFilters], ([query, options], [, previousOptions], onCleanup) => {
    if (options === previousOptions && query.q === requestQuery.value.q) return
    if (options !== previousOptions || !query.q) {
      requestQuery.value = query
      return
    }
    const timer = setTimeout(() => {
      requestQuery.value = query
    }, 250)
    onCleanup(() => clearTimeout(timer))
  })

  const {
    data,
    pending: fetchPending,
    error,
    refresh
  } = await useFetch('/api/public/plans', {
    query: requestQuery
  })
  const pending = computed(() => fetchPending.value || apiQuery.value.q !== requestQuery.value.q)

  const plans = computed(() => (data.value as any)?.plans || [])
  const crumbs = computed(() => {
    const sport = activeSportMeta.value
    if (!sport) return []
    const all = { label: t.value('public_training_plans'), to: '/training-plans' }
    if (!activeSubtypeLabel.value) return [all]
    return [
      all,
      {
        label: label('sport', sport.value),
        to: buildTrainingPlansBrowsePath({ sport: sport.value })
      }
    ]
  })
  const { data: session } = useAuth()
  const ownPlanPath = computed(() =>
    session.value ? '/plan' : `/join?callbackUrl=${encodeURIComponent('/plan')}`
  )
  const browsePath = computed(() =>
    buildTrainingPlansBrowsePath({
      sport: filters.sport,
      subtype: filters.subtype
    })
  )
  const queryWithoutPathFilters = computed(() =>
    Object.fromEntries(
      Object.entries({
        q: filters.q,
        skillLevel: filters.skillLevel,
        language: filters.language,
        daysPerWeek: apiQuery.value.daysPerWeek,
        lengthWeeks: apiQuery.value.lengthWeeks,
        weeklyVolumeBand: filters.weeklyVolumeBand,
        accessState: filters.accessState,
        sort: filters.sort === DEFAULT_SORT ? undefined : filters.sort
      }).filter(([, value]) => value !== '' && value !== undefined && value !== null)
    )
  )
  const hasFilters = computed(
    () =>
      Boolean(filters.sport) ||
      Object.keys(queryWithoutPathFilters.value).some((name) => name !== 'sort')
  )
  const canonicalUrl = computed(() => {
    const base = `${siteOrigin}${browsePath.value}`
    const queryString = new URLSearchParams(
      queryWithoutPathFilters.value as Record<string, string>
    ).toString()
    return queryString ? `${base}?${queryString}` : base
  })

  function pageTitle() {
    const sport = activeSportMeta.value ? label('sport', activeSportMeta.value.value) : ''
    let title = t.value('public_training_plans')
    if (sport && activeSubtypeLabel.value) {
      title = t.value('public_catalog_meta_sport_subtype', {
        sport,
        subtype: label('subtype', activeSubtypeLabel.value)
      })
    } else if (sport) {
      title = t.value('public_catalog_meta_sport', { sport })
    }
    return title
  }

  useSeoMeta({
    title: () => pageTitle(),
    description: () => t.value('public_catalog_meta_description'),
    ogTitle: () => pageTitle(),
    ogDescription: () => t.value('public_catalog_meta_description')
  })

  useHead({
    link: [{ rel: 'canonical', href: () => canonicalUrl.value }]
  })

  function applyFilters() {
    requestQuery.value = apiQuery.value
    router.push({
      path: browsePath.value,
      query: queryWithoutPathFilters.value
    })
  }

  function clearFilters() {
    filters.q = ''
    filters.sport = undefined
    filters.subtype = undefined
    filters.skillLevel = undefined
    filters.language = undefined
    filters.daysPerWeek = undefined
    filters.lengthWeeks = undefined
    filters.weeklyVolumeBand = undefined
    filters.accessState = undefined
    filters.sort = DEFAULT_SORT
    router.push({ path: '/training-plans', query: {} })
  }

  function handleSportChange(value?: string) {
    filters.sport = (value as PlanSport) || undefined
    if (
      !filters.sport ||
      (filters.subtype && !getSportSubtypeOptions(filters.sport).includes(filters.subtype))
    ) {
      filters.subtype = undefined
    }

    router.push({
      path: buildTrainingPlansBrowsePath({ sport: filters.sport, subtype: filters.subtype }),
      query: queryWithoutPathFilters.value
    })
  }

  function handleSubtypeChange(value?: string) {
    filters.subtype = value || undefined
    router.push({
      path: buildTrainingPlansBrowsePath({ sport: filters.sport, subtype: filters.subtype }),
      query: queryWithoutPathFilters.value
    })
  }

  function selectSportChip(value: string) {
    const nextSport = filters.sport === value ? undefined : (value as PlanSport)
    handleSportChange(nextSport)
  }
</script>
