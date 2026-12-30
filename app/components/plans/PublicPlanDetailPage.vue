<template>
  <div>
    <section class="brand-surface bg-default">
      <div class="public-wrap py-10 lg:py-16">
        <USkeleton v-if="pending" class="h-72 rounded-xl" />

        <template v-else-if="!plan">
          <h1 class="public-title">{{ t('public_plan_not_found') }}</h1>
          <p class="public-lead mt-4">{{ t('public_plan_removed') }}</p>
          <UButton to="/training-plans" size="lg" class="public-action mt-6">{{
            t('public_browse_all_plans')
          }}</UButton>
        </template>

        <template v-else>
          <PublicBreadcrumbs :items="crumbs" />
          <h1 class="public-title [overflow-wrap:anywhere]">{{ plan.name }}</h1>
          <p v-if="plan.publicHeadline" class="public-lead mt-4">{{ plan.publicHeadline }}</p>

          <component
            :is="coachPath ? NuxtLink : 'p'"
            :to="coachPath || undefined"
            class="mt-4 inline-flex min-h-11 items-center gap-3"
          >
            <UAvatar
              :src="plan.author?.image || undefined"
              :alt="plan.author?.displayName"
              size="md"
            />
            <span :class="{ 'underline underline-offset-4': coachPath }">{{
              t('public_by_author', { name: plan.author?.displayName })
            }}</span>
          </component>

          <PublicFacts :items="facts" class="mt-6" />

          <div class="mt-8 flex flex-col gap-4 lg:flex-row lg:items-center lg:gap-6">
            <UButton
              v-if="plan.fullAccess"
              :to="startPath"
              size="lg"
              class="public-action shrink-0"
              >{{ session ? t('public_open_library') : t('public_start_free') }}</UButton
            >
            <p class="max-w-[62ch] text-muted">
              {{
                plan.fullAccess
                  ? t(session ? 'public_how_to_start_member' : 'public_how_to_start', {
                      tab: $t({ key: 'plans_tab_public', ns: 'library' })
                    })
                  : t('public_restricted_text')
              }}
            </p>
          </div>
        </template>
      </div>
    </section>

    <template v-if="plan">
      <section v-if="plan.blocks?.length" class="public-section">
        <div class="public-wrap">
          <div class="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
            <h2 class="public-heading">
              {{ plan.previewMode ? t('public_sample_weeks') : t('public_week_example') }}
            </h2>
            <UButton
              v-if="plan.blocks.length > 1"
              color="neutral"
              variant="outline"
              size="lg"
              class="min-h-11"
              @click="allExpanded ? collapseAllBlocks() : expandAllBlocks()"
            >
              {{ allExpanded ? t('public_collapse_all') : t('public_expand_all') }}
            </UButton>
          </div>

          <div class="mt-8 space-y-4">
            <div
              v-for="block in plan.blocks"
              :key="block.id"
              class="rounded-xl border border-default bg-default"
            >
              <h3>
                <button
                  type="button"
                  class="flex w-full items-center justify-between gap-4 rounded-xl p-5 text-left"
                  :aria-expanded="isBlockExpanded(block.id)"
                  @click="toggleBlock(block.id)"
                >
                  <span class="min-w-0">
                    <span class="block text-xl font-semibold text-highlighted">{{
                      block.name
                    }}</span>
                    <span class="mt-1 block text-sm text-muted tabular-nums">{{
                      blockSummary(block)
                    }}</span>
                  </span>
                  <UIcon
                    name="i-ph-caret-down-bold"
                    class="size-5 shrink-0 text-muted transition-transform"
                    :class="{ 'rotate-180': isBlockExpanded(block.id) }"
                  />
                </button>
              </h3>

              <div v-if="isBlockExpanded(block.id) && block.weeks.length" class="px-5 pb-5">
                <div
                  v-if="block.weeks.length > 1"
                  class="flex flex-wrap gap-2"
                  role="group"
                  :aria-label="block.name"
                >
                  <UButton
                    v-for="week in block.weeks"
                    :key="week.id"
                    color="neutral"
                    :variant="selectedWeekIdMap[block.id] === week.id ? 'solid' : 'outline'"
                    :aria-pressed="selectedWeekIdMap[block.id] === week.id"
                    class="min-h-11 lg:min-h-9"
                    @click="selectedWeekIdMap[block.id] = week.id"
                    >{{ t('dashboard_week_number', { number: week.weekNumber }) }}</UButton
                  >
                </div>

                <template v-if="getSelectedWeek(block)">
                  <p class="mt-5 text-sm text-muted tabular-nums">
                    <span class="font-semibold text-highlighted">{{
                      t('dashboard_week_number', { number: getSelectedWeek(block).weekNumber })
                    }}</span>
                    {{ weekSummary(getSelectedWeek(block)) }}
                  </p>
                  <p v-if="getSelectedWeek(block).focus" class="mt-1 max-w-[70ch]">
                    {{ getSelectedWeek(block).focus }}
                  </p>
                  <PublicPlanWeek :week="getSelectedWeek(block)" class="mt-4" />
                </template>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section v-if="chartWeeks.length" class="public-section bg-default">
        <div class="public-wrap grid gap-x-16 gap-y-12 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center justify-between gap-4">
              <h2 class="public-heading">{{ t('public_progression') }}</h2>
              <div class="flex gap-2">
                <UButton
                  v-for="metric in ['tss', 'minutes'] as const"
                  :key="metric"
                  color="neutral"
                  :variant="chartMetric === metric ? 'solid' : 'outline'"
                  :aria-pressed="chartMetric === metric"
                  class="min-h-11 lg:min-h-9"
                  @click="chartMetric = metric"
                  >{{ metric === 'tss' ? 'TSS' : t('wizard_duration') }}</UButton
                >
              </div>
            </div>
            <PlanArchitectTimelineChart
              class="mt-8"
              :weeks="chartWeeks"
              :block-ranges="blockRanges"
              :metric="chartMetric"
              :label="t('public_progression')"
            />
          </div>

          <div v-if="weeklySports.length">
            <h2 class="text-xl font-semibold text-highlighted">{{ t('public_average_week') }}</h2>
            <ul class="mt-4">
              <li
                v-for="sport in weeklySports"
                :key="sport.type"
                class="flex items-center gap-3 border-t border-default py-3"
              >
                <UiSportIcon :type="sport.type" size="sm" />
                <span class="min-w-0 flex-1 font-medium text-highlighted">{{
                  typeLabel(sport.type)
                }}</span>
                <span class="text-right text-sm text-muted tabular-nums">{{ sport.text }}</span>
              </li>
              <li
                v-if="!plan.previewMode"
                class="flex justify-between gap-3 border-t border-default py-3 text-sm"
              >
                <span class="text-muted">{{ t('public_total_sessions') }}</span>
                <span class="font-semibold text-highlighted tabular-nums">{{
                  totalSessionCount
                }}</span>
              </li>
            </ul>
          </div>
        </div>
      </section>

      <section class="public-section">
        <div class="public-wrap">
          <div
            v-for="text in texts"
            :key="text.title"
            class="grid gap-x-12 gap-y-3 border-t border-accented py-8 first:border-t-0 first:pt-0 last:pb-0 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
          >
            <h2 class="text-xl font-semibold text-highlighted">{{ text.title }}</h2>
            <div>
              <p v-if="text.body" class="max-w-[70ch] whitespace-pre-wrap">{{ text.body }}</p>
              <p v-if="text.note" class="mt-3 max-w-[70ch] text-muted">{{ text.note }}</p>
            </div>
          </div>

          <div
            v-if="hasAuthorDetails"
            class="grid gap-x-12 gap-y-3 border-t border-accented py-8 first:border-t-0 first:pt-0 last:pb-0 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
          >
            <h2 class="text-xl font-semibold text-highlighted">{{ t('public_about_author') }}</h2>
            <div>
              <p class="font-semibold text-highlighted">
                {{
                  [plan.author.displayName, plan.author.coachingBrand, plan.author.location]
                    .filter(Boolean)
                    .join(' · ')
                }}
              </p>
              <PublicRichText v-if="plan.author.bio" :text="plan.author.bio" class="mt-2" />
              <div class="mt-2 flex flex-wrap gap-x-6">
                <NuxtLink v-if="coachPath" :to="coachPath" :class="linkClass">{{
                  t('public_view_profile')
                }}</NuxtLink>
                <a
                  v-for="link in authorLinks"
                  :key="`${link.label}-${link.url}`"
                  :href="link.url"
                  target="_blank"
                  rel="noopener noreferrer"
                  :class="linkClass"
                  >{{ link.label }}</a
                >
              </div>
            </div>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
  import { useTolgee, useTranslate } from '@tolgee/vue'
  import { NuxtLink } from '#components'
  import { computed, ref, watchEffect } from 'vue'
  import {
    buildPublicCoachPath,
    buildPublicPlanPath,
    buildTrainingPlansBrowsePath
  } from '#shared/public-plans'
  import PublicRichText from '~/components/public/PublicRichText.vue'
  import PlanArchitectTimelineChart from './PlanArchitectTimelineChart.vue'
  import PublicBreadcrumbs from './PublicBreadcrumbs.vue'
  import PublicFacts from './PublicFacts.vue'
  import PublicPlanWeek from './PublicPlanWeek.vue'
  import { enumLabel, chartTypeLabel } from '~/utils/enum-label'
  import { publicPlanDuration, publicPlanHours } from './publicPlanDuration'
  import { publicPlanLabel } from './publicPlanLabels'

  const { t } = useTranslate('plans')
  const tolgee = useTolgee(['language'])
  const language = computed(() => tolgee.value.getLanguage() || 'en')
  const { data: session } = useAuth()

  const props = defineProps<{
    overrideSlug?: string
  }>()

  const route = useRoute()
  const siteOrigin = String(useRuntimeConfig().public.siteUrl || useRequestURL().origin).replace(
    /\/$/,
    ''
  )

  const label = (group: string, value?: string | null) =>
    publicPlanLabel((key) => t.value(key), group, value)

  // Known values are translated for display; anything else is shown as stored.
  function mappedLabel(key: string, fallback: string) {
    const translated = t.value(key)
    return !translated || translated === key ? fallback : translated
  }

  function typeLabel(type: string) {
    const slug = type.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()
    return mappedLabel(`activity_${slug}`, chartTypeLabel(type))
  }

  function blockTypeLabel(type?: string | null) {
    if (!type) return ''
    return mappedLabel(`wizard_block_type_${type.toLowerCase()}`, enumLabel(type))
  }
  const slug = computed(() =>
    String(props.overrideSlug || route.params.planSlug || route.params.slug || '')
  )

  const { data, pending, error } = await useFetch(() => `/api/public/plans/${slug.value}`, {
    watch: [slug]
  })
  const plan = computed(() => (data.value as any)?.plan)

  if (import.meta.server && !plan.value) {
    const event = useRequestEvent()
    if (event) setResponseStatus(event, error.value?.statusCode ?? 404)
  }

  const expandedBlockIds = ref<string[]>([])
  const selectedWeekIdMap = ref<Record<string, string>>({})
  watch(slug, () => {
    expandedBlockIds.value = []
    selectedWeekIdMap.value = {}
  })
  const chartMetric = ref<'tss' | 'minutes'>('tss')

  const sportLabel = computed(() => label('sport', plan.value?.primarySport))
  const sportBrowsePath = computed(() =>
    plan.value?.primarySport
      ? buildTrainingPlansBrowsePath({ sport: plan.value.primarySport })
      : null
  )
  const subtypeBrowsePath = computed(() =>
    plan.value?.primarySport && plan.value?.sportSubtype
      ? buildTrainingPlansBrowsePath({
          sport: plan.value.primarySport,
          subtype: plan.value.sportSubtype
        })
      : null
  )
  const coachPath = computed(() => buildPublicCoachPath(plan.value?.author?.slug))
  const canonicalPath = computed(() => (plan.value ? buildPublicPlanPath(plan.value) : null))
  const visibleWeekCount = computed(
    () =>
      plan.value?.blocks?.reduce(
        (sum: number, block: any) => sum + (block.weeks?.length || 0),
        0
      ) || 0
  )
  const canonicalUrl = computed(() =>
    canonicalPath.value ? `${siteOrigin}${canonicalPath.value}` : ''
  )
  const linkClass = 'inline-flex min-h-11 items-center text-primary underline underline-offset-4'
  const authorLinks = computed(() => {
    const { websiteUrl, socialLinks } = plan.value?.author || {}
    return [
      ...(websiteUrl
        ? [{ label: websiteUrl.replace(/^https?:\/\//, '').replace(/\/$/, ''), url: websiteUrl }]
        : []),
      ...(Array.isArray(socialLinks) ? socialLinks : [])
    ]
  })
  const hasAuthorDetails = computed(() => {
    const author = plan.value?.author
    return Boolean(
      author?.bio || author?.location || author?.coachingBrand || authorLinks.value.length
    )
  })
  const skillLabel = computed(() => formatEnumLabel(plan.value?.skillLevel))
  const volumeLabel = computed(() => formatEnumLabel(plan.value?.weeklyVolumeBand))

  const totalSessionCount = computed(
    () =>
      plan.value?.blocks?.reduce(
        (sum: number, block: any) =>
          sum +
          block.weeks?.reduce(
            (wSum: number, week: any) =>
              wSum +
              (week.workouts?.filter((w: any) => w.type !== 'Rest' && w.type !== 'Recovery')
                .length || 0),
            0
          ),
        0
      ) || 0
  )

  const weeklySports = computed(() => {
    const aggregate = new Map<string, { count: number; seconds: number }>()
    plan.value?.blocks?.forEach((block: any) => {
      block.weeks?.forEach((week: any) => {
        week.workouts?.forEach((w: any) => {
          if (w.type === 'Rest' || w.type === 'Recovery') return
          const type = w.type || 'Other'
          const entry = aggregate.get(type) || { count: 0, seconds: 0 }
          entry.count++
          entry.seconds += w.durationSec || 0
          aggregate.set(type, entry)
        })
      })
    })
    const weeks = visibleWeekCount.value || 1
    return [...aggregate.entries()]
      .sort(([, a], [, b]) => b.count - a.count)
      .map(([type, { count, seconds }]) => ({
        type,
        text: [
          t.value('public_session_count', { count: Number((count / weeks).toFixed(1)) }),
          seconds && publicPlanDuration(language.value, seconds / weeks)
        ]
          .filter(Boolean)
          .join(' · ')
      }))
  })

  const chartWeeks = computed(() => {
    if (!plan.value?.blocks) return []
    const weeks: any[] = []
    plan.value.blocks.forEach((block: any) => {
      block.weeks.forEach((week: any) => {
        const workouts = week.workouts || []
        const scheduledMinutes = Math.round(
          workouts.reduce((sum: number, w: any) => sum + (w.durationSec || 0), 0) / 60
        )
        const scheduledTss = Math.round(
          workouts.reduce((sum: number, w: any) => sum + (w.tss || 0), 0)
        )

        const typeBreakdownMap = new Map<
          string,
          { label: string; count: number; minutes: number; tss: number }
        >()
        workouts.forEach((w: any) => {
          const rawType = w.type || 'Other'
          let type = 'Other'
          if (rawType.includes('Run')) type = 'Run'
          else if (rawType.includes('Ride')) type = 'Ride'
          else if (rawType.includes('Gym') || rawType.includes('Weight')) type = 'Gym'
          else if (rawType.includes('Rest')) type = 'Rest/Recovery'

          const entry = typeBreakdownMap.get(type) || { label: type, count: 0, minutes: 0, tss: 0 }
          entry.count++
          entry.minutes += (w.durationSec || 0) / 60
          entry.tss += w.tss || 0
          typeBreakdownMap.set(type, entry)
        })
        for (const entry of typeBreakdownMap.values()) {
          entry.minutes = Math.round(entry.minutes)
          entry.tss = Math.round(entry.tss)
        }

        weeks.push({
          weekId: week.id,
          weekNumber: week.weekNumber,
          displayWeekNumber: week.weekNumber,
          weekFocus: week.focus || '',
          blockName: block.name,
          blockType: block.type,
          targetMinutes: week.volumeTargetMinutes || 0,
          scheduledMinutes,
          targetTss: week.tssTarget || 0,
          scheduledTss,
          workoutCount: workouts.length,
          typeBreakdown: Array.from(typeBreakdownMap.values())
        })
      })
    })
    return weeks
  })

  const crumbs = computed(() =>
    [
      { label: t.value('public_training_plans'), to: '/training-plans' },
      { label: sportLabel.value, to: sportBrowsePath.value },
      { label: label('subtype', plan.value?.sportSubtype), to: subtypeBrowsePath.value }
    ].filter((item): item is { label: string; to: string } => Boolean(item.to))
  )

  const facts = computed(() => {
    const { lengthWeeks, daysPerWeek, sportSubtype, planLanguage, goalLabel, previewMode } =
      plan.value
    const hours = publicPlanHours(
      language.value,
      chartWeeks.value.map((week) => week.scheduledMinutes || week.targetMinutes)
    )
    return [
      {
        label: t.value('public_sport'),
        text: sportLabel.value,
        note: label('subtype', sportSubtype)
      },
      {
        label: t.value('public_length'),
        text: lengthWeeks ? t.value('architect_weeks_lower', { count: lengthWeeks }) : ''
      },
      hours
        ? {
            label: t.value(previewMode ? 'public_hours_sample' : 'public_hours_week'),
            text: hours
          }
        : { label: t.value('public_weekly_volume'), text: volumeLabel.value },
      { label: t.value('public_days_per_week'), text: daysPerWeek ? String(daysPerWeek) : '' },
      { label: t.value('public_skill_level'), text: skillLabel.value },
      { label: t.value('public_goal'), text: goalLabel },
      { label: t.value('public_plan_language'), text: label('language', planLanguage) }
    ].filter((fact): fact is { label: string; text: string; note?: string } => Boolean(fact.text))
  })

  const texts = computed(() => {
    const { publicDescription, description, methodology, whoItsFor, equipmentTags } = plan.value
    return [
      { title: t.value('dashboard_overview'), body: publicDescription || description },
      {
        title: t.value('public_who_this_is_for'),
        body: whoItsFor,
        note: equipmentTags?.length
          ? t.value('public_equipment', { list: equipmentTags.join(', ') })
          : ''
      },
      { title: t.value('public_methodology'), body: methodology },
      { title: t.value('public_faq'), body: plan.value.faq },
      { title: t.value('public_more_details'), body: plan.value.extraContent }
    ].filter((text) => text.body || text.note)
  })

  const startPath = computed(() =>
    session.value ? '/library/plans' : `/join?callbackUrl=${encodeURIComponent('/library/plans')}`
  )

  const blockRanges = computed(() => {
    if (!plan.value?.blocks) return []
    let currentIdx = 0
    return plan.value.blocks.map((block: any) => {
      const startIndex = currentIdx
      const numWeeks = block.weeks?.length || 0
      const endIndex = startIndex + numWeeks - 1
      currentIdx = endIndex + 1
      return {
        blockId: block.id,
        blockName: block.name,
        blockType: block.type,
        startIndex,
        endIndex
      }
    })
  })

  watchEffect(() => {
    if (plan.value?.blocks) {
      if (expandedBlockIds.value.length === 0 && plan.value.blocks.length > 0) {
        expandedBlockIds.value = [plan.value.blocks[0].id]
      }

      plan.value.blocks.forEach((block: any) => {
        if (!selectedWeekIdMap.value[block.id] && block.weeks?.length) {
          selectedWeekIdMap.value[block.id] = block.weeks[0].id
        }
      })
    }
  })

  function isBlockExpanded(blockId: string) {
    return expandedBlockIds.value.includes(blockId)
  }

  function toggleBlock(blockId: string) {
    if (expandedBlockIds.value.includes(blockId)) {
      expandedBlockIds.value = expandedBlockIds.value.filter((id) => id !== blockId)
    } else {
      expandedBlockIds.value.push(blockId)
    }
  }

  function expandAllBlocks() {
    expandedBlockIds.value = plan.value?.blocks?.map((b: any) => b.id) || []
  }

  function collapseAllBlocks() {
    expandedBlockIds.value = []
  }

  function getSelectedWeek(block: any) {
    const selectedId = selectedWeekIdMap.value[block.id]
    return block.weeks?.find((w: any) => w.id === selectedId)
  }

  function getBlockTss(block: any) {
    return Math.round(
      block.weeks?.reduce((sum: number, w: any) => sum + (w.tssTarget || 0), 0) || 0
    )
  }

  function getBlockMinutes(block: any) {
    return Math.round(
      block.weeks?.reduce((sum: number, w: any) => sum + (w.volumeTargetMinutes || 0), 0) || 0
    )
  }

  const allExpanded = computed(
    () => expandedBlockIds.value.length === (plan.value?.blocks?.length || 0)
  )

  function blockSummary(block: any) {
    const minutes = getBlockMinutes(block)
    const tss = getBlockTss(block)
    const type = blockTypeLabel(block.type)
    return [
      type !== block.name && type,
      t.value('architect_weeks_lower', { count: block.weeks.length }),
      minutes && publicPlanDuration(language.value, minutes * 60),
      tss && `${tss} TSS`
    ]
      .filter(Boolean)
      .join(' · ')
  }

  function weekSummary(week: any) {
    return week.tssTarget ? ` · ${week.tssTarget} TSS` : ''
  }

  watchEffect(() => {
    if (
      canonicalPath.value &&
      route.path !== canonicalPath.value &&
      plan.value?.slug === slug.value &&
      route.path === `/training-plans/${slug.value}`
    ) {
      navigateTo(canonicalPath.value, { replace: true, redirectCode: 301 })
    }
  })

  const pageTitle = () => plan.value?.name || t.value('public_plan_not_found')
  const pageDescription = () =>
    plan.value?.publicDescription ||
    plan.value?.publicHeadline ||
    t.value('public_plan_meta_description')

  useSeoMeta({
    title: pageTitle,
    description: pageDescription,
    ogTitle: pageTitle,
    ogDescription: pageDescription
  })

  useHead(() => ({
    link: canonicalUrl.value ? [{ rel: 'canonical', href: canonicalUrl.value }] : [],
    script: plan.value
      ? [
          {
            type: 'application/ld+json',
            textContent: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'Course',
              name: plan.value.name,
              description: plan.value.publicDescription,
              provider: {
                '@type': 'Person',
                name: plan.value.author?.displayName,
                url: coachPath.value ? `${siteOrigin}${coachPath.value}` : undefined
              },
              educationalLevel: plan.value.skillLevel,
              inLanguage: plan.value.planLanguage,
              url: canonicalUrl.value
            })
          }
        ]
      : []
  }))

  function formatEnumLabel(value?: string | null) {
    if (!value) return null
    const translated = label('level', value)
    if (translated !== value) return translated
    return enumLabel(value)
  }
</script>
