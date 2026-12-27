<template>
  <div>
    <SharePageState v-if="pending" loading :message="t('plan_loading')" />
    <SharePageState v-else-if="error" :message="error.data?.message || t('plan_invalid_link')" />

    <template v-else-if="plan">
      <SharePageHeader
        :byline="
          t('plan_shared_by', {
            name: user?.displayName || user?.name || t('common_default_user')
          })
        "
        :image="user?.image || null"
        :name="user?.displayName || user?.name || t('common_user')"
        :title="plan.name || t('plan_default_name')"
      >
        <span v-if="plan.goal?.title">{{ t('plan_goal', { goal: plan.goal.title }) }}</span>
        <span v-if="plan.startDate">
          {{ t('plan_starts', { date: formatDate(plan.startDate) }) }}
        </span>
        <span v-if="plan.blocks?.length">
          {{ t('plan_blocks', { count: plan.blocks.length }) }}
        </span>
      </SharePageHeader>

      <div class="public-wrap space-y-8 py-6 lg:py-10">
        <p v-if="plan.description" class="max-w-3xl whitespace-pre-wrap text-toned">
          {{ plan.description }}
        </p>

        <section v-for="block in plan.blocks" :key="block.id">
          <div class="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 class="text-lg font-semibold text-highlighted">{{ block.name }}</h2>
            <span class="text-sm text-muted">
              {{ t('plan_weeks', { count: block.weeks?.length || 0 }) }}
            </span>
          </div>

          <div class="grid grid-cols-1 items-start gap-4 md:grid-cols-2 lg:grid-cols-3">
            <div
              v-for="week in block.weeks"
              :key="week.id"
              class="rounded-xl border border-default bg-default p-4"
            >
              <div class="flex flex-wrap items-baseline justify-between gap-x-2">
                <h3 class="text-base font-semibold text-highlighted">
                  {{ t('plan_week_number', { number: week.weekNumber }) }}
                </h3>
                <span class="text-xs text-muted">
                  {{ formatMonthDay(week.startDate) }} - {{ formatMonthDay(week.endDate) }}
                </span>
              </div>
              <p v-if="week.focus" class="mt-1 text-sm text-muted">
                {{ t('plan_focus', { focus: week.focus }) }}
              </p>

              <p v-if="week.workouts?.length === 0" class="py-4 text-sm text-muted">
                {{ t('plan_no_workouts') }}
              </p>

              <ul v-else class="mt-3 divide-y divide-default border-t border-default">
                <li v-for="workout in week.workouts" :key="workout.id">
                  <component
                    :is="workout.shareToken?.token ? NuxtLink : 'div'"
                    :to="
                      workout.shareToken?.token
                        ? `/share/planned-workout/${workout.shareToken.token}`
                        : undefined
                    "
                    class="-mx-2 flex min-h-11 items-center gap-3 rounded-lg px-2 py-3"
                    :class="workout.shareToken?.token && 'transition-colors hover:bg-muted'"
                  >
                    <UiSportIcon :type="workout.type" size="sm" planned />
                    <div class="min-w-0 flex-1">
                      <div class="line-clamp-2 text-sm font-medium text-highlighted">
                        {{ workout.title }}
                      </div>
                      <div class="flex flex-wrap gap-x-3 text-xs text-muted tabular-nums">
                        <span>{{ formatDay(workout) }}</span>
                        <span v-if="workout.durationSec">
                          {{ formatDuration(workout.durationSec) }}
                        </span>
                        <span v-if="workout.tss">{{ Math.round(workout.tss) }} TSS</span>
                      </div>
                    </div>
                    <MiniWorkoutChart
                      v-if="workout.structuredWorkout"
                      :workout="workout"
                      :sport-settings="workout.chartThresholds"
                      class="h-10 w-20 shrink-0"
                    />
                    <UIcon
                      v-if="workout.shareToken?.token"
                      name="i-ph-caret-right-bold"
                      class="size-4 shrink-0 text-dimmed"
                    />
                  </component>
                </li>
              </ul>
            </div>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import { publicPlanDay } from '~/components/plans/publicPlanDay'

  const { t } = useTranslate('share')
  const { formatLocalizedDate } = useLocalizedDate()

  definePageMeta({
    layout: 'share'
  })

  const NuxtLink = resolveComponent('NuxtLink')
  const route = useRoute()
  const token = computed(() => String(route.params.token || ''))

  const { data, pending, error } = (await useAsyncData<any>(
    () => `public-plan-${token.value}`,
    () => ($fetch as any)(`/api/public/plans/access/${token.value}`),
    { watch: [token] }
  )) as any

  if (import.meta.server && (!data.value?.plan || error.value)) {
    const event = useRequestEvent()
    if (event) setResponseStatus(event, error.value?.statusCode ?? 404)
  }

  const plan = computed(() => data.value?.plan)
  const user = computed(() => data.value?.plan?.author)

  // Meta tags
  const pageTitle = computed(() => {
    if (plan.value?.name) {
      return `${t.value('plan_meta_title', { name: plan.value.name })} | Coach Watts`
    }
    return `${t.value('plan_meta_title_fallback')} | Coach Watts`
  })
  const pageDescription = computed(() => {
    if (plan.value) {
      return t
        .value('plan_meta_description', {
          name: plan.value.name,
          description: plan.value.description || ''
        })
        .substring(0, 160)
    }
    return t.value('plan_meta_description_fallback')
  })

  useHead({
    title: () =>
      plan.value?.name
        ? t.value('plan_meta_title', { name: plan.value.name })
        : t.value('plan_meta_title_fallback'),
    meta: [
      { name: 'description', content: pageDescription },
      { name: 'robots', content: 'noindex, nofollow' },
      { property: 'og:title', content: pageTitle },
      { property: 'og:description', content: pageDescription },
      { property: 'og:type', content: 'article' }
    ]
  })

  function formatDate(d: string | Date) {
    if (!d) return ''
    return formatLocalizedDate(d, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    })
  }

  function formatMonthDay(d: string | Date) {
    if (!d) return ''
    return formatLocalizedDate(d, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  }

  function formatDay(workout: any) {
    const day = publicPlanDay(workout)
    if (day === undefined) return ''
    // 2024-01-01 was a Monday
    return formatLocalizedDate(new Date(Date.UTC(2024, 0, 1 + day)), {
      weekday: 'short',
      timeZone: 'UTC'
    })
  }

  function formatDuration(seconds: number) {
    if (!seconds) return '-'
    const hours = Math.floor(seconds / 3600)
    const mins = Math.floor((seconds % 3600) / 60)

    if (hours > 0) {
      return `${hours}h ${mins}m`
    }
    return `${mins}m`
  }
</script>
