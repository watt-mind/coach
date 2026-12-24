<template>
  <div class="relative overflow-hidden bg-default/50">
    <div class="absolute inset-x-0 top-0 h-[28rem] border-b border-default/10 bg-default/5"></div>

    <div class="relative mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      <div class="mb-6 flex flex-wrap items-center gap-2 text-sm text-muted">
        <NuxtLink to="/" class="transition-colors hover:text-primary">{{
          t('public_home')
        }}</NuxtLink>
        <span>/</span>
        <NuxtLink to="/training-plans" class="transition-colors hover:text-primary">{{
          t('public_training_plans')
        }}</NuxtLink>
        <template v-if="activeSportMeta">
          <span>/</span>
          <NuxtLink :to="sportBrowsePath" class="transition-colors hover:text-primary">
            {{ label('sport', activeSportMeta.value) }}
          </NuxtLink>
        </template>
        <template v-if="activeSubtypeLabel">
          <span>/</span>
          <span class="text-highlighted">{{ label('subtype', activeSubtypeLabel) }}</span>
        </template>
      </div>

      <div class="rounded-[2rem] border border-default/70 bg-default p-6 shadow-sm sm:p-8 lg:p-10">
        <div class="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div class="max-w-3xl">
            <p class="text-xs font-black uppercase tracking-[0.28em] text-primary">
              {{ t('public_marketplace_beta') }}
            </p>
            <h1
              class="mt-4 text-4xl font-black tracking-tight text-highlighted sm:text-5xl lg:text-6xl"
            >
              {{ t('public_catalog_title') }}
            </h1>
            <p class="mt-4 max-w-2xl text-base leading-7 text-muted sm:text-lg">
              {{ t('public_catalog_subtitle') }}
            </p>
          </div>
        </div>
      </div>

      <div class="mt-8 grid gap-8 xl:grid-cols-[320px_minmax(0,1fr)]">
        <div class="space-y-6 xl:sticky xl:top-24 xl:self-start">
          <UCard class="border border-default/70 bg-default shadow-sm">
            <template #header>
              <div>
                <div class="text-lg font-bold text-highlighted">{{ t('architect_filters') }}</div>
                <p class="mt-1 text-sm text-muted">
                  {{ t('public_filters_help') }}
                </p>
              </div>
            </template>

            <div class="space-y-4">
              <UFormField :label="t('public_search')">
                <UInput
                  v-model="filters.q"
                  :placeholder="t('public_search_placeholder')"
                  class="w-full"
                />
              </UFormField>

              <UFormField :label="t('public_sport')">
                <USelect
                  v-model="filters.sport"
                  :items="sportOptions"
                  value-key="value"
                  class="w-full"
                  @update:model-value="handleSportChange"
                />
              </UFormField>

              <UFormField :label="t('public_subtype')">
                <USelect
                  v-model="filters.subtype"
                  :items="subtypeItems"
                  class="w-full"
                  :disabled="!filters.sport"
                  @update:model-value="handleSubtypeChange"
                />
              </UFormField>

              <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
                <UFormField :label="t('public_skill_level')">
                  <USelect v-model="filters.skillLevel" :items="skillLevelOptions" class="w-full" />
                </UFormField>

                <UFormField :label="t('public_language')">
                  <USelect v-model="filters.language" :items="languageOptions" class="w-full" />
                </UFormField>

                <UFormField :label="t('public_days_per_week')">
                  <UInput
                    v-model.number="filters.daysPerWeek"
                    type="number"
                    min="1"
                    max="14"
                    class="w-full"
                  />
                </UFormField>

                <UFormField :label="t('public_length_weeks')">
                  <UInput
                    v-model.number="filters.lengthWeeks"
                    type="number"
                    min="1"
                    max="52"
                    class="w-full"
                  />
                </UFormField>

                <UFormField :label="t('public_weekly_volume')">
                  <USelect
                    v-model="filters.weeklyVolumeBand"
                    :items="volumeBandOptions"
                    class="w-full"
                  />
                </UFormField>

                <UFormField :label="t('public_access')">
                  <USelect
                    v-model="filters.accessState"
                    :items="accessStateOptions"
                    class="w-full"
                  />
                </UFormField>
              </div>

              <UFormField :label="t('public_sort')">
                <USelect
                  v-model="filters.sort"
                  :items="sortOptions"
                  value-key="value"
                  label-key="label"
                  class="w-full"
                />
              </UFormField>

              <div class="flex gap-2 pt-2">
                <UButton
                  color="primary"
                  class="flex-1 justify-center"
                  @click="
                    () => {
                      void applyFilters()
                    }
                  "
                  >{{ t('public_apply_filters') }}</UButton
                >
                <UButton
                  color="neutral"
                  variant="ghost"
                  @click="
                    () => {
                      void clearFilters()
                    }
                  "
                  >{{ t('public_reset') }}</UButton
                >
              </div>
            </div>
          </UCard>

          <div
            class="rounded-[1.75rem] border border-default/60 bg-slate-900 p-6 text-white shadow-xl"
          >
            <div class="text-xs font-black uppercase tracking-[0.24em] text-primary-300">
              {{ t('public_coach_pages') }}
            </div>
            <h2 class="mt-3 text-2xl font-black tracking-tight">
              {{ t('public_authored_title') }}
            </h2>
            <p class="mt-3 text-sm leading-6 text-slate-300">
              {{ t('public_authored_text') }}
            </p>
          </div>
        </div>

        <div class="space-y-6">
          <div
            class="flex flex-col gap-4 rounded-[1.75rem] border border-default/70 bg-default p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between"
          >
            <div>
              <p class="text-sm text-muted">
                {{ t('public_plan_count', { count: plans.length }) }}
              </p>
              <h2 class="mt-1 text-2xl font-black tracking-tight text-highlighted">
                {{
                  label('subtype', activeSubtypeLabel) ||
                  label('sport', activeSportMeta?.value) ||
                  t('public_all_plans')
                }}
              </h2>
            </div>

            <div class="flex flex-wrap gap-2">
              <UButton
                v-for="sport in sportOptions"
                :key="sport.value"
                size="sm"
                :color="filters.sport === sport.value ? 'primary' : 'neutral'"
                :variant="filters.sport === sport.value ? 'soft' : 'ghost'"
                @click="
                  () => {
                    void selectSportChip(sport.value)
                  }
                "
              >
                {{ sport.label }}
              </UButton>
            </div>
          </div>

          <div class="space-y-6">
            <div v-if="pending" class="space-y-6">
              <USkeleton v-for="i in 4" :key="i" class="h-64 w-full rounded-[2.2rem]" />
            </div>

            <div
              v-else-if="plans.length === 0"
              class="rounded-[2rem] border border-dashed border-default/80 bg-default/70 p-12 text-center"
            >
              <h2 class="text-2xl font-black tracking-tight text-highlighted">
                {{ t('public_no_match_title') }}
              </h2>
              <p class="mt-3 text-sm text-muted">
                {{ t('public_no_match_text') }}
              </p>
              <UButton
                color="primary"
                class="mt-6"
                @click="
                  () => {
                    void clearFilters()
                  }
                "
                >{{ t('architect_reset_filters') }}</UButton
              >
            </div>

            <div v-else class="space-y-6">
              <PublicPlanCard v-for="plan in plans" :key="plan.id" :plan="plan" />
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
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
  const requestUrl = useRequestURL()
  const runtimeConfig = useRuntimeConfig()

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

  const filters = reactive<{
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
  }>({
    q: (route.query.q as string) || '',
    sport: (activeSportMeta.value?.value as PlanSport) || undefined,
    subtype: activeSubtypeLabel.value || undefined,
    skillLevel: (route.query.skillLevel as PlanSkillLevel) || undefined,
    language: (route.query.language as PlanLanguage) || undefined,
    daysPerWeek: route.query.daysPerWeek ? Number(route.query.daysPerWeek) : undefined,
    lengthWeeks: route.query.lengthWeeks ? Number(route.query.lengthWeeks) : undefined,
    weeklyVolumeBand: (route.query.weeklyVolumeBand as PlanVolumeBand) || undefined,
    accessState: (route.query.accessState as Exclude<PlanAccessState, 'PRIVATE'>) || undefined,
    sort: (route.query.sort as string) || 'featured'
  })

  watch(
    [activeSportMeta, activeSubtypeLabel],
    ([sport, subtype]) => {
      filters.sport = (sport?.value as PlanSport) || undefined
      filters.subtype = subtype || undefined
    },
    { immediate: true }
  )

  watch(
    () => filters.sport,
    (newSport) => {
      if (!newSport) return
      const nextSubtypeOptions = getSportSubtypeOptions(newSport)
      if (filters.subtype && !nextSubtypeOptions.includes(filters.subtype)) {
        filters.subtype = undefined
      }
    }
  )

  const subtypeOptions = computed(() => {
    if (!filters.sport) return []
    return getSportSubtypeOptions(filters.sport)
  })

  const subtypeItems = computed(() =>
    subtypeOptions.value.map((value) => ({ label: label('subtype', value), value }))
  )

  const apiQuery = computed(() =>
    Object.fromEntries(
      Object.entries({
        q: filters.q,
        sport: filters.sport,
        subtype: filters.subtype,
        skillLevel: filters.skillLevel,
        language: filters.language,
        daysPerWeek: filters.daysPerWeek,
        lengthWeeks: filters.lengthWeeks,
        weeklyVolumeBand: filters.weeklyVolumeBand,
        accessState: filters.accessState,
        sort: filters.sort
      }).filter(([, value]) => value !== '' && value !== undefined && value !== null)
    )
  )

  const { data, pending } = await useFetch('/api/public/plans', {
    query: apiQuery
  })

  const plans = computed(() => (data.value as any)?.plans || [])
  const sportBrowsePath = computed(() => buildTrainingPlansBrowsePath({ sport: filters.sport }))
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
        daysPerWeek: filters.daysPerWeek,
        lengthWeeks: filters.lengthWeeks,
        weeklyVolumeBand: filters.weeklyVolumeBand,
        accessState: filters.accessState,
        sort: filters.sort
      }).filter(([, value]) => value !== '' && value !== undefined && value !== null)
    )
  )
  const canonicalUrl = computed(() => {
    const base = `${runtimeConfig.public.siteUrl || requestUrl.origin}${browsePath.value}`
    const queryString = new URLSearchParams(
      queryWithoutPathFilters.value as Record<string, string>
    ).toString()
    return queryString ? `${base}?${queryString}` : base
  })

  function pageTitle() {
    const sport = activeSportMeta.value ? label('sport', activeSportMeta.value.value) : ''
    let title = t.value('public_catalog_meta_default')
    if (sport && activeSubtypeLabel.value) {
      title = t.value('public_catalog_meta_sport_subtype', {
        sport,
        subtype: label('subtype', activeSubtypeLabel.value)
      })
    } else if (sport) {
      title = t.value('public_catalog_meta_sport', { sport })
    }
    return `${title} | Coach Watts`
  }

  useSeoMeta({
    title: () => pageTitle(),
    description: () => t.value('public_catalog_meta_description'),
    ogTitle: () => pageTitle(),
    ogDescription: () => t.value('public_catalog_meta_description')
  })

  useHead({
    link: [{ rel: 'canonical', href: canonicalUrl.value }]
  })

  function applyFilters() {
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
    filters.sort = 'featured'
    router.push({ path: '/training-plans', query: {} })
  }

  function handleSportChange(value?: string) {
    filters.sport = (value as PlanSport) || undefined
    if (!filters.sport) {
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
