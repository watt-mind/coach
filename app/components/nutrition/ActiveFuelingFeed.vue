<template>
  <div class="space-y-6">
    <!-- Next Fueling Task (The "Next Steps") -->
    <UCard color="primary" variant="subtle">
      <template #header>
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <UIcon name="i-lucide-zap" class="size-5 text-primary-500" />
            <h3 class="text-base font-semibold leading-6">{{ t('upcoming_target') }}</h3>
          </div>
          <UBadge v-if="loading" color="neutral" variant="subtle" size="xs">
            {{ t('loading') }}
          </UBadge>
        </div>
      </template>

      <div v-if="loading" class="space-y-3">
        <USkeleton class="h-12 w-full" />
        <USkeleton class="h-10 w-full" />
      </div>

      <div v-else-if="feed?.nextWindow" class="space-y-4">
        <div
          class="p-3 bg-white dark:bg-gray-900 rounded-lg border border-primary-100 dark:border-primary-900/50"
        >
          <div class="flex justify-between items-start mb-2">
            <div>
              <span class="text-xs font-bold uppercase text-gray-500">{{
                formatWindowType(feed.nextWindow.type)
              }}</span>
              <h4 class="text-sm font-bold">
                {{ feed.nextWindow.workoutTitle || t('daily_baseline') }}
              </h4>
            </div>
            <div class="text-right">
              <span class="text-lg font-black text-primary-600 dark:text-primary-400"
                >{{ feed.nextWindow.targetCarbs }}g</span
              >
              <p class="text-[10px] text-gray-500">
                {{ isTimingOnlyWindow ? t('timing_target') : t('carb_target') }}
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2 text-xs text-gray-500">
            <UIcon name="i-lucide-clock" class="size-3" />
            <span>{{ formatTimeRange(feed.nextWindow.startTime, feed.nextWindow.endTime) }}</span>
          </div>

          <div
            v-if="feed.nextWindow.carryoverCredit > 0 || feed.nextWindow.requiredCarbs >= 0"
            class="mt-2 text-[11px] space-y-1"
          >
            <p
              v-if="feed.nextWindow.carryoverCredit > 0"
              class="text-emerald-600 dark:text-emerald-400"
            >
              {{ t('carryover_credit', { grams: feed.nextWindow.carryoverCredit }) }}
            </p>
            <p class="text-gray-500 dark:text-gray-400">
              {{ t('required_now', { grams: Math.max(0, feed.nextWindow.requiredCarbs || 0) }) }}
            </p>
          </div>

          <p v-if="isTimingOnlyWindow" class="mt-2 text-[11px] text-amber-600 dark:text-amber-400">
            {{
              t('timing_reached', {
                actual: feed.dailyCarbStatus.actual,
                target: feed.dailyCarbStatus.target
              })
            }}
          </p>
        </div>

        <!-- Locked / Planned Meal Display -->
        <div
          v-if="feed.nextWindow.lockedMeal"
          class="p-3 bg-success-50 dark:bg-success-900/10 rounded-lg border border-success-200 dark:border-success-800"
        >
          <div class="flex items-center justify-between mb-2">
            <div class="flex items-center gap-2">
              <UIcon name="i-lucide-lock" class="size-4 text-success-500" />
              <span class="text-xs font-bold text-success-700 dark:text-success-300">{{
                t('chart_planned_meal')
              }}</span>
            </div>
            <UButton
              :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
              size="xs"
              color="neutral"
              variant="ghost"
              icon="i-lucide-pencil"
              @click="
                () => {
                  void $emit('open-ai-helper', feed.nextWindow)
                }
              "
            />
          </div>

          <div class="space-y-2">
            <p class="text-sm font-bold text-gray-900 dark:text-white">
              {{ feed.nextWindow.lockedMeal.title }}
            </p>
            <NutritionExcludedFoodWarning v-if="feed.nextWindow.lockedMeal.namesExcludedFood" />
            <div class="flex items-center gap-2">
              <UBadge color="success" variant="subtle" size="xs">
                {{ t('chart_impact_carbs', { value: feed.nextWindow.lockedMeal.totals.carbs }) }}
              </UBadge>
              <UBadge color="neutral" variant="subtle" size="xs">
                {{ feed.nextWindow.lockedMeal.absorptionType }}
              </UBadge>
            </div>
            <div class="flex flex-wrap gap-1 mt-1">
              <span
                v-for="ing in feed.nextWindow.lockedMeal.ingredients"
                :key="ing.item"
                class="text-[10px] text-gray-500 bg-white dark:bg-gray-800 px-1.5 py-0.5 rounded border border-gray-100 dark:border-gray-800"
              >
                {{ ing.quantity }}{{ ing.unit }} {{ ing.item }}
              </span>
            </div>
          </div>
        </div>

        <div
          v-else-if="displayRecommendation"
          class="p-3 bg-primary-50 dark:bg-primary-900/10 rounded-lg border border-dashed border-primary-200 dark:border-primary-800"
        >
          <div class="flex items-center gap-2 mb-2">
            <UIcon name="i-lucide-sparkles" class="size-4 text-primary-500" />
            <span class="text-xs font-bold text-primary-700 dark:text-primary-300">{{
              t('ai_suggestion')
            }}</span>
          </div>

          <div v-if="feed.mealRecommendation" class="space-y-2">
            <p class="text-sm font-bold text-gray-900 dark:text-white">
              {{ feed.mealRecommendation.item }}
            </p>
            <div class="flex items-center gap-2">
              <UBadge color="primary" variant="subtle" size="xs">
                {{ t('chart_impact_carbs', { value: feed.mealRecommendation.carbs }) }}
              </UBadge>
              <UBadge color="neutral" variant="subtle" size="xs">
                {{ feed.mealRecommendation.absorptionType }}
              </UBadge>
            </div>
            <p class="text-[10px] text-gray-500 font-medium uppercase tracking-tight">
              {{ t('rec_timing', { timing: timingText(feed.mealRecommendation.timing) }) }}
            </p>
            <p
              v-if="feed.mealRecommendation.reasoning"
              class="text-xs text-gray-500 italic leading-relaxed mt-1"
            >
              {{ feed.mealRecommendation.reasoning }}
            </p>
          </div>

          <p v-else class="text-sm font-medium mb-3">
            {{ t('eat_suggestion', { grams: feed.suggestedIntake.carbs }) }} •
            {{ t(absorptionNoteKey(feed.suggestedIntake.absorptionType)) }} •
            <span class="text-primary-600">{{ timingText(feed.suggestedIntake.timing) }}</span>
          </p>

          <UButton
            size="xs"
            block
            class="mt-3"
            color="primary"
            variant="outline"
            icon="i-lucide-utensils"
            @click="
              () => {
                void $emit('open-ai-helper', displayRecommendation)
              }
            "
          >
            {{ t('get_meal_ideas') }}
          </UButton>
        </div>

        <div
          v-else-if="isTimingOnlyWindow || dailyCarbReached"
          class="p-3 bg-amber-50 dark:bg-amber-900/10 rounded-lg border border-dashed border-amber-200 dark:border-amber-800"
        >
          <div class="flex items-center gap-2 mb-1">
            <UIcon name="i-lucide-info" class="size-4 text-amber-500" />
            <span class="text-xs font-bold text-amber-700 dark:text-amber-300">{{
              t('daily_target_reached')
            }}</span>
          </div>
          <p class="text-xs text-amber-700 dark:text-amber-300 leading-relaxed">
            {{
              t('daily_reached_detail', {
                actual: feed.dailyCarbStatus.actual,
                target: feed.dailyCarbStatus.target
              })
            }}
          </p>
        </div>
      </div>

      <div v-else class="text-center py-6 text-gray-500">
        <UIcon name="i-lucide-check-circle" class="size-8 mb-2 opacity-20" />
        <p class="text-sm">{{ t('all_windows_complete') }}</p>
      </div>
    </UCard>

    <!-- Recent Activity (The "History") -->
    <UCard>
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-history" class="size-5 text-gray-500" />
          <h3 class="text-base font-semibold leading-6 text-gray-900 dark:text-white">
            {{ t('recent_fueling') }}
          </h3>
        </div>
      </template>

      <div v-if="loading" class="space-y-4">
        <div v-for="i in 3" :key="i" class="flex gap-3">
          <USkeleton class="size-10 rounded-full" />
          <div class="flex-1 space-y-2">
            <USkeleton class="h-4 w-1/2" />
            <USkeleton class="h-3 w-1/3" />
          </div>
        </div>
      </div>

      <div v-else-if="feed?.recentItems?.length" class="space-y-4">
        <div v-for="item in feed.recentItems" :key="item.id" class="flex items-center gap-3 group">
          <div class="relative">
            <!-- Progress Ring for Absorption -->
            <svg class="size-10 -rotate-90">
              <circle
                cx="20"
                cy="20"
                r="18"
                fill="none"
                stroke="currentColor"
                stroke-width="3"
                class="text-gray-100 dark:text-gray-800"
              />
              <circle
                cx="20"
                cy="20"
                r="18"
                fill="none"
                stroke="currentColor"
                stroke-width="3"
                stroke-dasharray="113"
                :stroke-dashoffset="113 - (113 * item.absorptionProgress) / 100"
                class="text-success-500 transition-all duration-1000"
              />
            </svg>
            <div class="absolute inset-0 flex items-center justify-center">
              <UIcon :name="getMealIcon(item.mealType)" class="size-4 text-gray-400" />
            </div>
          </div>

          <div class="flex-1 min-w-0">
            <div class="flex justify-between items-start">
              <h4 class="text-sm font-medium truncate pr-2">{{ item.name }}</h4>
              <span class="text-xs font-bold text-gray-900 dark:text-white">{{ item.carbs }}g</span>
            </div>
            <div class="flex justify-between items-center mt-0.5">
              <span class="text-[10px] text-gray-500">{{ formatRelativeTime(item.loggedAt) }}</span>
              <span
                class="text-[10px] font-medium"
                :class="item.absorptionProgress === 100 ? 'text-success-500' : 'text-primary-500'"
              >
                {{
                  item.absorptionProgress === 100
                    ? t('absorbed')
                    : t('percent_absorbed', { percent: item.absorptionProgress })
                }}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div v-else class="text-center py-6 text-gray-500">
        <p class="text-xs italic">{{ t('no_recent_items') }}</p>
      </div>
    </UCard>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { absorptionNoteKey } from '~/utils/nutrition-absorption'
  import { formatDistanceToNow } from 'date-fns'

  const { t } = useTranslate('nutrition')

  const props = defineProps<{
    feed: any
    loading: boolean
  }>()

  defineEmits(['open-ai-helper'])

  // The server writes the timing in English; anything unknown is shown as it is.
  function timingText(timing?: string) {
    if (timing === 'Now (in fueling window)') return t.value('timing_now')
    const minutes = timing?.match(/^In ~(\d+) min$/)?.[1]
    return minutes ? t.value('timing_in_minutes', { minutes }) : timing
  }

  const displayRecommendation = computed(() => {
    if (props.feed?.mealRecommendation) {
      return {
        carbs: props.feed.mealRecommendation.carbs,
        absorptionType: props.feed.mealRecommendation.absorptionType,
        timing: props.feed.mealRecommendation.timing,
        item: props.feed.mealRecommendation.item,
        basedOnWindowType: props.feed.mealRecommendation.windowType || 'fueling window',
        // The AI recommendation carries no window identity of its own; bind it to the window it
        // is being shown against so a lock lands on the right one.
        windowKey: props.feed.nextWindow?.windowKey
      }
    }
    return props.feed?.suggestedIntake
  })

  const dailyCarbReached = computed(() => props.feed?.dailyCarbStatus?.reached === true)
  const isTimingOnlyWindow = computed(
    () => props.feed?.nextWindow?.timingOnly === true && dailyCarbReached.value
  )

  function formatWindowType(type: string) {
    return type.replace('_', ' ')
  }

  function formatTimeRange(start: string, end: string) {
    const { formatDate } = useFormat()
    return `${formatDate(new Date(start), 'HH:mm')} - ${formatDate(new Date(end), 'HH:mm')}`
  }

  function formatRelativeTime(date: string | Date) {
    const d = typeof date === 'string' ? new Date(date) : date
    if (!(d instanceof Date) || isNaN(d.getTime())) return ''
    return formatDistanceToNow(d, { addSuffix: true })
  }

  function getMealIcon(type: string) {
    switch (type) {
      case 'breakfast':
        return 'i-lucide-coffee'
      case 'lunch':
        return 'i-lucide-sun'
      case 'dinner':
        return 'i-lucide-moon'
      default:
        return 'i-lucide-apple'
    }
  }
</script>
