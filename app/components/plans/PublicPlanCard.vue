<template>
  <article
    class="relative rounded-xl border border-default bg-default p-4 transition-colors hover:border-primary sm:p-6"
  >
    <div class="flex flex-wrap items-start gap-x-4 gap-y-3">
      <UiSportIcon :type="plan.primarySport" class="mt-0.5 shrink-0" />
      <div class="min-w-0 flex-1">
        <h2 class="text-xl font-semibold text-highlighted [overflow-wrap:anywhere]">
          <!-- The link covers the whole card. -->
          <NuxtLink :to="planPath" class="after:absolute after:inset-0 after:rounded-xl">
            {{ plan.name || t('dashboard_untitled') }}
          </NuxtLink>
        </h2>
        <component
          :is="coachPath ? NuxtLink : 'p'"
          :to="coachPath || undefined"
          class="text-sm text-muted"
          :class="{
            'relative z-10 inline-flex min-h-11 items-center underline underline-offset-4 hover:text-highlighted lg:min-h-0':
              coachPath
          }"
        >
          {{ authorLine }}
        </component>
      </div>
      <div class="flex w-full shrink-0 gap-2 sm:w-auto">
        <UBadge v-if="plan.isFeatured" color="primary" variant="soft">{{
          t('public_featured')
        }}</UBadge>
        <UBadge color="neutral" variant="soft">
          {{ plan.accessState === 'FREE' ? t('public_free') : t('public_preview') }}
        </UBadge>
      </div>
    </div>

    <p v-if="summary" class="mt-4 line-clamp-2 max-w-[75ch] text-base text-default">
      {{ summary }}
    </p>

    <dl class="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-default pt-4 sm:grid-cols-4">
      <div v-for="fact in facts" :key="fact.label" class="min-w-0">
        <dt class="text-sm text-muted">{{ fact.label }}</dt>
        <dd class="mt-0.5 font-semibold text-highlighted">{{ fact.value }}</dd>
      </div>
    </dl>
  </article>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { NuxtLink } from '#components'
  import { computed } from 'vue'
  import { buildPublicCoachPath, buildPublicPlanPath } from '#shared/public-plans'
  import { enumLabel } from '~/utils/enum-label'
  import { publicPlanLabel } from './publicPlanLabels'

  const { t } = useTranslate('plans')

  const { plan } = defineProps<{ plan: any }>()

  const planPath = computed(() => buildPublicPlanPath(plan))
  const coachPath = computed(() => buildPublicCoachPath(plan.author?.slug))
  const summary = computed(
    () => plan.publicHeadline || plan.publicDescription || plan.description || ''
  )
  const authorLine = computed(() =>
    [t.value('public_by_author', { name: plan.author.displayName }), plan.author.coachingBrand]
      .filter(Boolean)
      .join(' · ')
  )
  const facts = computed(() => [
    {
      label: t.value('public_length'),
      value: plan.lengthWeeks
        ? t.value('architect_weeks_lower', { count: plan.lengthWeeks })
        : t.value('public_flexible')
    },
    {
      label: t.value('public_days_per_week'),
      value: plan.daysPerWeek ? String(plan.daysPerWeek) : t.value('public_flexible')
    },
    {
      label: t.value('public_weekly_volume'),
      value: levelLabel(plan.weeklyVolumeBand) || t.value('public_flexible')
    },
    {
      label: t.value('public_skill_level'),
      value: levelLabel(plan.skillLevel) || t.value('public_all')
    }
  ])

  function levelLabel(value?: string | null) {
    const translated = publicPlanLabel((key) => t.value(key), 'level', value)
    return translated === value ? enumLabel(value) : translated
  }
</script>
