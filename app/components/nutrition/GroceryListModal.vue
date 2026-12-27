<template>
  <UModal
    v-model:open="isOpen"
    :title="t('grocery_modal_title')"
    :description="t('grocery_modal_desc')"
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <div class="space-y-4">
        <UTabs v-model="groceryRange" :items="groceryRangeOptions" :content="false" size="sm" />

        <div v-if="!groceryLoading && groceryData.items.length">
          <p class="text-base font-semibold tabular-nums text-highlighted">
            {{ groceryData.totals.ingredients }} {{ t('ingredients_count') }}
            <span class="text-sm font-normal text-muted">
              {{ t('from_meals', { count: groceryData.totals.meals }) }}
            </span>
          </p>
          <p class="mt-1 text-sm text-muted">{{ t('grocery_rows_note') }}</p>
        </div>

        <div v-if="groceryLoading" class="py-10 flex items-center justify-center">
          <UIcon name="i-ph-circle-notch-bold" class="size-6 animate-spin text-dimmed" />
        </div>

        <div
          v-if="!groceryLoading && groceryData.excludedMeals.length"
          data-testid="grocery-excluded-meals"
          class="space-y-1 text-sm"
        >
          <p class="flex items-start gap-1 font-semibold text-warning">
            <UIcon name="i-ph-warning-bold" class="mt-0.5 size-4 shrink-0" />
            {{ t('grocery_excluded_meals') }}
          </p>
          <p class="text-muted">{{ formatGrocerySources(groceryData.excludedMeals) }}</p>
        </div>

        <div v-if="groceryFailed" data-testid="grocery-failed" class="py-8 text-center text-muted">
          <p class="text-sm font-medium text-highlighted">{{ t('grocery_load_failed_title') }}</p>
          <p class="mx-auto mt-1 max-w-sm text-sm">{{ t('grocery_load_failed_description') }}</p>
        </div>

        <div v-if="showEmpty" class="py-8 text-center text-muted">
          <p class="text-sm font-medium text-highlighted">{{ t('grocery_none') }}</p>
          <p class="mx-auto mt-1 max-w-sm text-sm">
            {{
              groceryRange === 'week'
                ? t('grocery_week_hint', { start: shortDay(weekStart), end: shortDay(weekEnd) })
                : t('grocery_forward_hint')
            }}
          </p>
        </div>

        <ul v-if="!groceryLoading && groceryData.items.length" class="divide-y divide-default">
          <li
            v-for="item in groceryData.items"
            :key="`${item.ingredient}-${item.unit}`"
            class="py-3"
          >
            <div class="flex items-center gap-3">
              <span class="text-sm font-medium text-highlighted">{{ item.ingredient }}</span>
              <span class="ml-auto whitespace-nowrap text-sm tabular-nums text-default">
                {{ formatGroceryQuantity(item) }}{{ item.unit ? ` ${item.unit}` : '' }}
              </span>
            </div>
            <p class="mt-0.5 text-xs text-muted">
              {{ formatGrocerySources(item.sourceMeals) }}
            </p>
          </li>
        </ul>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { addDays, format, parseISO } from 'date-fns'
  import { roundIngredientQuantity } from '#shared/meal-share'

  const props = defineProps<{
    /** The plan week shown on the page, for the "Week" range. */
    weekStart: string
    weekEnd: string
  }>()

  const isOpen = defineModel<boolean>('open', { default: false })

  const { t } = useTranslate('nutrition')
  const { serverError } = useServerMessage()
  const { formatLocalizedDate } = useLocalizedDate()
  const { formatDateUTC, getUserLocalDate } = useFormat()
  const toast = useToast()

  const shortDay = (day: string) =>
    formatLocalizedDate(day, { month: 'short', day: 'numeric', timeZone: 'UTC' })

  const groceryLoading = ref(false)
  const groceryFailed = ref(false)
  const groceryRange = ref<'week' | '24h' | '48h' | '7d'>('week')
  const groceryData = ref<{
    items: any[]
    excludedMeals: Array<{ date: string; title: string }>
    totals: { ingredients: number; meals: number }
  }>({
    items: [],
    excludedMeals: [],
    totals: { ingredients: 0, meals: 0 }
  })

  const showEmpty = computed(
    () =>
      !groceryLoading.value &&
      !groceryFailed.value &&
      !groceryData.value.items.length &&
      !groceryData.value.excludedMeals.length
  )

  const groceryRangeOptions = computed(() => [
    { value: 'week' as const, label: t.value('range_week') },
    { value: '24h' as const, label: t.value('range_hours', { count: 24 }) },
    { value: '48h' as const, label: t.value('range_hours', { count: 48 }) },
    { value: '7d' as const, label: t.value('range_days', { count: 7 }) }
  ])

  function getGroceryQuery() {
    // 'week' covers the plan week currently shown in the dashboard; the hours count from now and
    // the days from today. The API treats `end` as inclusive end-of-day.
    if (groceryRange.value === '24h') return { hours: 24 }
    if (groceryRange.value === '48h') return { hours: 48 }
    if (groceryRange.value === 'week') {
      return { start: props.weekStart, end: props.weekEnd }
    }
    const start = formatDateUTC(getUserLocalDate(), 'yyyy-MM-dd')
    return { start, end: format(addDays(parseISO(start), 6), 'yyyy-MM-dd') }
  }

  // An answer that arrives after another range was chosen is dropped.
  let latestLoad = 0

  async function loadGroceryList() {
    const load = ++latestLoad
    groceryLoading.value = true
    groceryFailed.value = false
    try {
      const response = await $fetch<any, string & {}>('/api/nutrition/grocery', {
        query: getGroceryQuery()
      })
      if (load !== latestLoad) return
      groceryData.value = {
        items: (response as any).items || [],
        excludedMeals: (response as any).excludedMeals || [],
        totals: (response as any).totals || { ingredients: 0, meals: 0 }
      }
    } catch (error: any) {
      if (load !== latestLoad) return
      groceryFailed.value = true
      console.error('Failed to load grocery list:', error)
      groceryData.value = {
        items: [],
        excludedMeals: [],
        totals: { ingredients: 0, meals: 0 }
      }
      toast.add({
        title: t.value('grocery_load_failed_title'),
        description: serverError(error) || t.value('grocery_load_failed_description'),
        color: 'error'
      })
    } finally {
      if (load === latestLoad) groceryLoading.value = false
    }
  }

  /** The sum of the numbers, and the amounts written as words beside it. */
  function formatGroceryQuantity(item: { quantity: number; writtenQuantities?: string[] }) {
    const sum = Number.isFinite(item.quantity) ? roundIngredientQuantity(item.quantity) : 0
    const written = item.writtenQuantities ?? []
    return [...(sum || !written.length ? [sum] : []), ...written].join(' + ')
  }

  function formatGrocerySources(sourceMeals: Array<{ date: string; title: string }> = []) {
    return sourceMeals.map((meal) => `${shortDay(meal.date)}: ${meal.title}`).join(' · ')
  }

  watch(isOpen, (open) => {
    if (open) {
      loadGroceryList()
    }
  })

  watch(groceryRange, () => {
    if (isOpen.value) {
      loadGroceryList()
    }
  })
</script>
