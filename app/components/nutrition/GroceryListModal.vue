<template>
  <UModal
    v-model:open="isOpen"
    :title="t('grocery_modal_title')"
    :description="t('grocery_modal_desc')"
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <div class="space-y-4">
        <div class="flex flex-wrap items-center gap-2">
          <UButton
            v-for="option in groceryRangeOptions"
            :key="option.value"
            :aria-pressed="groceryRange === option.value"
            size="xs"
            :color="groceryRange === option.value ? 'primary' : 'neutral'"
            :variant="groceryRange === option.value ? 'solid' : 'soft'"
            @click="
              () => {
                groceryRange = option.value
              }
            "
          >
            {{ option.label }}
          </UButton>
        </div>

        <div class="p-4 bg-muted rounded-xl">
          <div class="flex flex-wrap items-baseline gap-3">
            <span class="text-3xl font-semibold text-primary">
              {{ groceryData.totals.ingredients }}
            </span>
            <span class="text-sm text-primary">{{ t('ingredients_count') }}</span>
            <span class="text-xs text-primary">
              {{ t('from_meals', { count: groceryData.totals.meals }) }}
            </span>
          </div>
          <p class="text-2xs text-primary mt-1">
            {{ t('grocery_built') }}
          </p>
        </div>

        <div v-if="groceryLoading" class="py-10 flex items-center justify-center">
          <UIcon name="i-ph-circle-notch-bold" class="size-6 animate-spin text-dimmed" />
        </div>

        <div v-else-if="!groceryData.items.length" class="py-8 text-center text-muted">
          <p>{{ t('grocery_none') }}</p>
          <p class="mt-1 text-xs">
            {{
              groceryRange === 'week'
                ? t('grocery_week_hint', { start: weekStart, end: weekEnd })
                : t('grocery_forward_hint')
            }}
          </p>
        </div>

        <ul v-else class="space-y-2">
          <li
            v-for="item in groceryData.items"
            :key="`${item.ingredient}-${item.unit}`"
            class="rounded-lg border border-default px-3 py-2"
          >
            <div class="flex items-center gap-3">
              <span class="font-semibold">{{ item.ingredient }}</span>
              <span class="text-sm text-primary ml-auto">
                {{ formatGroceryQuantity(item.quantity) }}{{ item.unit ? ` ${item.unit}` : '' }}
              </span>
            </div>
            <p class="mt-1 text-2xs text-muted">
              {{ formatGrocerySources(item.sourceMeals) }}
            </p>
          </li>
        </ul>

        <div class="p-3 bg-muted rounded-lg text-xs text-primary">
          <strong>{{ t('grocery_tip_title') }}</strong> {{ t('grocery_rows_note') }}
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { addDays, format } from 'date-fns'

  const props = defineProps<{
    /** The plan week shown on the page, for the "Week" range. */
    weekStart: string
    weekEnd: string
  }>()

  const isOpen = defineModel<boolean>('open', { default: false })

  const { t } = useTranslate('nutrition')
  const { serverError } = useServerMessage()
  const toast = useToast()

  const groceryLoading = ref(false)
  const groceryRange = ref<'week' | '24h' | '48h' | '7d'>('week')
  const groceryData = ref<{ items: any[]; totals: { ingredients: number; meals: number } }>({
    items: [],
    totals: { ingredients: 0, meals: 0 }
  })

  const groceryRangeOptions = computed(() => [
    { value: 'week' as const, label: t.value('range_week') },
    { value: '24h' as const, label: '24h' },
    { value: '48h' as const, label: '48h' },
    { value: '7d' as const, label: '7d' }
  ])

  function getGroceryRangeDates() {
    // 'week' covers the plan week currently shown in the dashboard; the hour-based
    // options roll forward from today. The API treats `end` as inclusive end-of-day.
    if (groceryRange.value === 'week') {
      return { start: props.weekStart, end: props.weekEnd }
    }
    const start = format(new Date(), 'yyyy-MM-dd')
    if (groceryRange.value === '24h') {
      return { start, end: start }
    }
    if (groceryRange.value === '7d') {
      return { start, end: format(addDays(new Date(), 6), 'yyyy-MM-dd') }
    }
    return { start, end: format(addDays(new Date(), 1), 'yyyy-MM-dd') }
  }

  async function loadGroceryList() {
    groceryLoading.value = true
    try {
      const range = getGroceryRangeDates()
      const response = await $fetch<any, string & {}>('/api/nutrition/grocery', {
        query: range
      })
      groceryData.value = {
        items: (response as any).items || [],
        totals: (response as any).totals || { ingredients: 0, meals: 0 }
      }
    } catch (error: any) {
      console.error('Failed to load grocery list:', error)
      groceryData.value = {
        items: [],
        totals: { ingredients: 0, meals: 0 }
      }
      toast.add({
        title: t.value('grocery_load_failed_title'),
        description: serverError(error) || t.value('grocery_load_failed_description'),
        color: 'error'
      })
    } finally {
      groceryLoading.value = false
    }
  }

  function formatGroceryQuantity(value: number) {
    if (!Number.isFinite(value)) return '0'
    return Math.round(value * 10) / 10
  }

  function formatGrocerySources(sourceMeals: Array<{ date: string; title: string }> = []) {
    return sourceMeals.map((meal) => `${meal.date} • ${meal.title}`).join(' · ')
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
