<script setup lang="ts">
  /** What to eat next, how much and when. Reads the answer of `/api/nutrition/active-feed`. */
  import { ABSORPTION_ADVICE } from '~/utils/absorption-advice'
  import { useTranslate } from '@tolgee/vue'
  import { useDocumentVisibility, useIntervalFn, useNow } from '@vueuse/core'
  import { mealIngredientQuantity, mealShare } from '#shared/meal-share'

  const props = withDefaults(
    defineProps<{
      feed: any
      loading?: boolean
      /** Inside another card: smaller, and without the page's main button. */
      compact?: boolean
    }>(),
    { loading: false, compact: false }
  )

  /** `stale`: the window shown may no longer be the next one. */
  const emit = defineEmits<{ log: [window: any]; ideas: [window: any]; stale: [] }>()

  const { t } = useTranslate('nutrition')
  const { formatDate } = useFormat()
  const { windowName } = useFuelingWindowName()

  const nextWindow = computed(() => props.feed?.nextWindow ?? null)
  /** What is still to be eaten of the planned meal, as a part of 1. */
  const openShare = computed(() => {
    const total = Number(nextWindow.value?.lockedMeal?.totals?.carbs) || 0
    const open = nextWindow.value?.plannedCarbs
    return total > 0 && open != null ? Math.min(1, open / total) : 1
  })
  const plannedMeal = computed(() =>
    openShare.value > 0 ? (nextWindow.value?.lockedMeal ?? null) : null
  )
  const dailyCarbs = computed(() => props.feed?.dailyCarbStatus)
  /** The goal of today says nothing about a window that is planned with the day before or after. */
  const isGoalReached = computed(() => dailyCarbs.value?.reached && !nextWindow.value?.planDate)
  const required = computed(() => Math.max(0, nextWindow.value?.requiredCarbs || 0))
  /** What was logged, saved as a meal or carried over to this window. */
  const covered = computed(() => {
    const { targetCarbs = 0, unmetCarbs, carryoverCredit = 0 } = nextWindow.value ?? {}
    if (unmetCarbs == null) return Math.max(0, targetCarbs - required.value)
    return Math.max(0, Math.round(targetCarbs - unmetCarbs + carryoverCredit))
  })
  /** The daily goal leaves less than the window still asks for. */
  const isCapped = computed(
    () => (nextWindow.value?.targetCarbs || 0) - covered.value - required.value > 1
  )

  const state = computed(() => {
    if (!nextWindow.value) return 'done'
    if (isGoalReached.value) return 'daily_reached'
    if (plannedMeal.value) return 'meal'
    return required.value > 0 ? 'target' : 'covered'
  })
  const isOpen = computed(() => state.value === 'meal' || state.value === 'target')

  const grams = computed(() =>
    Math.round(
      plannedMeal.value ? (plannedMeal.value.totals?.carbs || 0) * openShare.value : required.value
    )
  )

  const headline = computed(() => {
    if (state.value === 'done') {
      return t.value(dailyCarbs.value?.reached ? 'all_windows_complete' : 'next_none_left')
    }
    if (state.value === 'daily_reached') return t.value('daily_target_reached')
    if (state.value === 'covered') return t.value('next_covered')
    return t.value('next_carbs', { grams: grams.value })
  })

  const now = useNow({ scheduler: (cb) => useIntervalFn(cb, 60_000) })
  const minutesToStart = computed(() =>
    Math.round((new Date(nextWindow.value?.startTime).getTime() - now.value.getTime()) / 60000)
  )

  const RETRY_MS = 5 * 60_000
  let endedWindow = ''
  let askedAt = 0
  let isAnswered = false
  /** The ended window whose successor was asked for and has not arrived by the next check. */
  const overdueWindow = ref('')
  const isOverdue = computed(
    () => Boolean(overdueWindow.value) && overdueWindow.value === nextWindow.value?.endTime
  )
  const visibility = useDocumentVisibility()
  watch(
    () => props.feed,
    () => {
      // An answer can still name the window that ended, when this clock is ahead of the server's
      isAnswered = true
      overdueWindow.value = ''
    }
  )
  watch(now, (time) => {
    // A tab that comes back asks anyway
    if (visibility.value === 'hidden') return
    const end = nextWindow.value?.endTime
    if (!end || time.getTime() < new Date(end).getTime()) return
    if (end === endedWindow) {
      if (!isAnswered) overdueWindow.value = end
      if (time.getTime() - askedAt < RETRY_MS) return
    }
    endedWindow = end
    askedAt = time.getTime()
    isAnswered = false
    emit('stale')
  })
  watch(visibility, (state) => {
    if (state === 'visible') emit('stale')
  })
  const when = computed(() => {
    if (!isOpen.value) return t.value('next_title')
    if (minutesToStart.value <= 0) return t.value('next_title_now')
    if (minutesToStart.value > 120) return t.value('next_title')
    return t.value('next_title_minutes', { minutes: minutesToStart.value })
  })

  const clock = (date: string) => formatDate(new Date(date), 'HH:mm')
  const place = computed(() => {
    const { startTime, endTime } = nextWindow.value
    const range = t.value('time_range', { start: clock(startTime), end: clock(endTime) })
    return `${range} · ${windowName(nextWindow.value)}`
  })

  /** The suggested amount is a first portion of the window's target, never a second target. */
  const suggestion = computed(() => {
    if (plannedMeal.value) return t.value('next_planned_meal', { meal: plannedMeal.value.title })
    if (isGoalReached.value) {
      return t.value('daily_reached_detail', {
        actual: dailyCarbs.value.actual,
        target: dailyCarbs.value.target
      })
    }

    const meal = props.feed?.mealRecommendation
    if (meal && isOpen.value) {
      const values = { item: meal.item, grams: meal.carbs }
      return t.value(meal.carbs < grams.value ? 'next_meal_first' : 'next_meal', values)
    }

    const portion = props.feed?.suggestedIntake
    if (!portion) return ''
    const kind = t.value(ABSORPTION_ADVICE[portion.absorptionType] ?? 'next_kind_balanced')
    if (portion.carbs >= grams.value) return kind
    const first = t.value(minutesToStart.value <= 0 ? 'next_portion_now' : 'next_portion', {
      grams: portion.carbs,
      end: clock(nextWindow.value.endTime)
    })
    return `${first} ${kind}`
  })

  const ingredients = computed(() => {
    const portion = { allocation: { ratio: mealShare(plannedMeal.value) * openShare.value } }
    return (plannedMeal.value?.ingredients ?? [])
      .map(
        (ingredient: any) =>
          `${mealIngredientQuantity(portion, ingredient)}${ingredient.unit} ${ingredient.item || ingredient.name}`
      )
      .join(' · ')
  })

  function openIdeas() {
    const { planDate, targetProtein, targetKcal } = nextWindow.value
    const share = plannedMeal.value ? openShare.value : 1
    emit('ideas', {
      ...nextWindow.value,
      date: planDate || props.feed.dateKey,
      targetCarbs: grams.value,
      targetProtein: Math.round((targetProtein || 0) * share),
      targetKcal: Math.round((targetKcal || 0) * share)
    })
  }
</script>

<template>
  <div v-if="loading" class="space-y-3">
    <USkeleton class="h-4 w-24" />
    <USkeleton class="h-9 w-48" />
    <USkeleton class="h-5 w-64 max-w-full" />
  </div>

  <div v-else-if="!feed || isOverdue" class="space-y-2">
    <p class="text-sm text-muted">{{ t('load_error_feed') }}</p>
    <UButton size="sm" color="neutral" variant="outline" @click="emit('stale')">
      {{ $t({ key: 'retry', ns: 'common' }) }}
    </UButton>
  </div>

  <div v-else data-testid="next-fueling" :data-state="state">
    <h2 class="text-sm font-medium text-muted">{{ when }}</h2>
    <p
      class="mt-1 font-semibold tracking-tight tabular-nums text-highlighted"
      :class="compact ? (isOpen ? 'text-2xl' : 'text-lg') : isOpen ? 'text-3xl' : 'text-2xl'"
    >
      {{ headline }}
    </p>
    <p v-if="nextWindow && state !== 'daily_reached'" class="mt-1 text-base text-default">
      {{ place }}
    </p>

    <p v-if="state === 'target' && covered > 0" class="mt-1 text-sm tabular-nums text-muted">
      {{ t('next_partly_covered', { target: nextWindow.targetCarbs, covered }) }}
    </p>
    <p v-if="state === 'target' && isCapped" class="mt-1 text-sm tabular-nums text-muted">
      {{ t('next_daily_budget', { grams: required }) }}
    </p>

    <p v-if="suggestion" class="mt-3 max-w-prose text-base text-toned">{{ suggestion }}</p>
    <template v-if="!compact">
      <p v-if="ingredients" class="mt-1 max-w-prose text-sm text-muted">{{ ingredients }}</p>
      <p
        v-else-if="state === 'target' && feed.mealRecommendation?.reasoning"
        class="mt-1 max-w-prose text-sm text-muted"
      >
        {{ feed.mealRecommendation.reasoning }}
      </p>
    </template>
    <NutritionExcludedFoodWarning v-if="plannedMeal?.namesExcludedFood" class="mt-2" />

    <div class="mt-4 flex flex-wrap gap-2">
      <UButton
        :color="compact ? 'neutral' : 'primary'"
        :variant="compact ? 'outline' : 'solid'"
        :size="compact ? 'sm' : 'lg'"
        icon="i-ph-plus-bold"
        @click="emit('log', nextWindow)"
      >
        {{ t('log_food') }}
      </UButton>
      <UButton
        v-if="isOpen && !compact"
        color="neutral"
        variant="outline"
        size="lg"
        icon="i-ph-fork-knife-bold"
        @click="openIdeas"
      >
        {{ t(plannedMeal ? 'change_meal' : 'get_meal_ideas') }}
      </UButton>
      <slot name="actions" />
    </div>
  </div>
</template>
