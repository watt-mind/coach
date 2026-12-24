<template>
  <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
    <!-- Loading State -->
    <div v-if="pending" class="flex items-center justify-center py-12">
      <div class="text-center">
        <div class="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-primary-500" />
        <p class="mt-4 text-sm text-gray-600 dark:text-gray-400">{{ t('plan_loading') }}</p>
      </div>
    </div>

    <!-- Error State -->
    <div v-else-if="error" class="text-center py-12">
      <div class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-8 max-w-md mx-auto">
        <UIcon
          name="i-heroicons-exclamation-triangle"
          class="w-12 h-12 text-red-500 mx-auto mb-4"
        />
        <h3 class="text-lg font-semibold text-gray-900 dark:text-white mb-2">
          {{ t('common_unavailable') }}
        </h3>
        <p class="text-gray-600 dark:text-gray-400 mb-6">
          {{ error.message || t('plan_invalid_link') }}
        </p>
        <UButton to="/" color="primary" variant="solid">{{ t('common_go_home') }}</UButton>
      </div>
    </div>

    <!-- Plan Content -->
    <div v-else-if="plan" class="space-y-8">
      <!-- Header Section -->
      <div
        class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 border border-gray-200 dark:border-gray-700"
      >
        <div class="flex items-start justify-between mb-4">
          <div class="flex-1">
            <div class="flex items-center gap-3 mb-2">
              <UAvatar
                v-if="user?.image"
                :src="user.image"
                :alt="user.displayName || user.name || t('common_user')"
                size="xs"
              />
              <span class="text-sm text-gray-500 dark:text-gray-400">
                {{
                  t('plan_shared_by', {
                    name: user?.displayName || user?.name || t('common_default_user')
                  })
                }}
              </span>
            </div>
            <h1 class="text-2xl font-bold text-gray-900 dark:text-white mb-2">
              {{ plan.name || t('plan_default_name') }}
            </h1>
            <div class="flex flex-wrap gap-3 text-sm text-gray-600 dark:text-gray-400">
              <div v-if="plan.goal?.title" class="flex items-center gap-1">
                <UIcon name="i-heroicons-trophy" class="w-4 h-4 text-amber-500" />
                {{ t('plan_goal', { goal: plan.goal.title }) }}
              </div>
              <div v-if="plan.startDate" class="flex items-center gap-1">
                <UIcon name="i-heroicons-calendar" class="w-4 h-4" />
                {{ t('plan_starts', { date: formatDate(plan.startDate) }) }}
              </div>
              <div v-if="plan.blocks?.length" class="flex items-center gap-1">
                <UIcon name="i-heroicons-squares-2x2" class="w-4 h-4" />
                {{ t('plan_blocks', { count: plan.blocks.length }) }}
              </div>
            </div>
          </div>
          <div class="flex gap-2">
            <span
              class="px-3 py-1 rounded-full text-xs font-semibold bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200"
            >
              {{ t('plan_default_name') }}
            </span>
          </div>
        </div>

        <div v-if="plan.description" class="mt-4 p-4 bg-gray-50 dark:bg-gray-800/50 rounded-lg">
          <p class="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
            {{ plan.description }}
          </p>
        </div>
      </div>

      <!-- Blocks and Weeks -->
      <div v-for="block in plan.blocks" :key="block.id" class="space-y-4">
        <div class="flex items-center justify-between">
          <h2 class="text-xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <UIcon name="i-heroicons-cube-transparent" class="w-6 h-6 text-primary-500" />
            {{ block.name }}
          </h2>
          <UBadge color="neutral" variant="soft">{{
            t('plan_weeks', { count: block.weeks?.length || 0 })
          }}</UBadge>
        </div>

        <div class="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          <div
            v-for="week in block.weeks"
            :key="week.id"
            class="bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden flex flex-col"
          >
            <div
              class="px-4 py-3 bg-gray-50 dark:bg-gray-900/50 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center"
            >
              <h3 class="font-semibold text-gray-900 dark:text-white">
                {{ t('plan_week_number', { number: week.weekNumber }) }}
              </h3>
              <span class="text-xs text-gray-500 dark:text-gray-400">
                {{ formatMonthDay(week.startDate) }} -
                {{ formatMonthDay(week.endDate) }}
              </span>
            </div>

            <div class="p-4 flex-1 space-y-3">
              <div v-if="week.focus" class="text-sm text-gray-600 dark:text-gray-400 italic mb-2">
                {{ t('plan_focus', { focus: week.focus }) }}
              </div>

              <div
                v-if="week.workouts?.length === 0"
                class="text-sm text-gray-500 text-center py-4"
              >
                {{ t('plan_no_workouts') }}
              </div>

              <NuxtLink
                v-for="workout in week.workouts"
                :key="workout.id"
                :to="
                  workout.shareToken?.token
                    ? `/share/planned-workout/${workout.shareToken.token}`
                    : '#'
                "
                :class="[
                  'block p-3 rounded-md border transition-colors relative group',
                  workout.shareToken?.token
                    ? 'border-gray-200 dark:border-gray-700 hover:border-primary-500 dark:hover:border-primary-500 hover:bg-primary-50 dark:hover:bg-primary-900/10 cursor-pointer'
                    : 'border-transparent bg-gray-50 dark:bg-gray-800 opacity-75 cursor-default'
                ]"
              >
                <div class="flex items-center justify-between gap-4">
                  <div class="flex-1 min-w-0">
                    <div class="flex justify-between items-start mb-1 pr-6">
                      <span
                        class="text-sm font-medium text-gray-900 dark:text-white line-clamp-1"
                        >{{ workout.title }}</span
                      >
                    </div>
                    <div class="flex items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
                      <span class="flex items-center gap-1">
                        <UIcon name="i-heroicons-calendar" class="w-3 h-3" />
                        {{ formatDay(workout.date) }}
                      </span>
                      <span v-if="workout.durationSec" class="flex items-center gap-1">
                        <UIcon name="i-heroicons-clock" class="w-3 h-3" />
                        {{ formatDuration(workout.durationSec) }}
                      </span>
                      <span
                        v-if="workout.tss"
                        class="flex items-center gap-1 text-amber-600 dark:text-amber-500"
                      >
                        <UIcon name="i-heroicons-bolt" class="w-3 h-3" />
                        {{ Math.round(workout.tss) }} TSS
                      </span>
                    </div>
                  </div>

                  <div v-if="workout.structuredWorkout" class="shrink-0">
                    <MiniWorkoutChart :workout="workout" class="w-20 h-10 opacity-75" />
                  </div>
                </div>

                <UIcon
                  v-if="workout.shareToken?.token"
                  name="i-heroicons-arrow-top-right-on-square"
                  class="w-4 h-4 text-gray-400 opacity-0 group-hover:opacity-100 transition-opacity absolute top-3 right-3"
                />
              </NuxtLink>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'

  const { t } = useTranslate('share')
  const { formatLocalizedDate } = useLocalizedDate()

  definePageMeta({
    layout: 'share'
  })

  const route = useRoute()
  const token = route.params.token as string

  const { data, pending, error } = (await useAsyncData<any>(`public-plan-${token}`, () =>
    ($fetch as any)(`/api/public/plans/access/${token}`)
  )) as any

  const plan = computed(() => data.value?.plan)
  const user = computed(() => data.value?.plan?.author)

  // Meta tags
  const pageTitle = computed(() => {
    if (plan.value?.name) {
      return `${t.value('plan_meta_title', { name: plan.value.name })} | Coach Wattz`
    }
    return `${t.value('plan_meta_title_fallback')} | Coach Wattz`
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
    title: pageTitle,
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

  function formatDay(d: string | Date) {
    if (!d) return ''
    return formatLocalizedDate(d, { weekday: 'short', timeZone: 'UTC' })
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
