<template>
  <UCard
    class="relative group transition-all duration-300 hover:ring-2 hover:ring-primary-500/50 cursor-pointer"
    :class="{ 'ring-2 ring-primary-500': selected }"
    @click="
      () => {
        void $emit('select')
      }
    "
  >
    <div class="space-y-3">
      <!-- Header -->
      <div class="flex justify-between items-start gap-2">
        <div>
          <h4 class="text-sm font-semibold text-highlighted">
            {{ option.title }}
          </h4>
          <NutritionExcludedFoodWarning v-if="option.namesExcludedFood" class="mt-1" />
          <div class="flex items-center gap-2 mt-1">
            <UBadge color="neutral" variant="subtle" size="xs">
              {{ option.absorptionType }}
            </UBadge>
            <span class="text-2xs text-muted flex items-center gap-1">
              <UIcon name="i-lucide-clock" class="size-3" />
              {{ t('prep_minutes', { minutes: option.prepMinutes }) }}
            </span>
          </div>
        </div>
        <div class="text-right">
          <span class="text-lg font-semibold text-primary-600 dark:text-primary-400">
            {{ option.totals.carbs }}g
          </span>
          <p class="text-xs text-muted font-medium">
            {{ t('history_table_carbs') }}
          </p>
        </div>
      </div>

      <!-- Macros -->
      <div class="grid grid-cols-3 gap-2 py-2 border-y border-default">
        <div class="text-center">
          <p class="text-xs text-muted font-medium">{{ t('macro_pro') }}</p>
          <p class="text-xs font-semibold">{{ option.totals.protein }}g</p>
        </div>
        <div class="text-center border-x border-default">
          <p class="text-xs text-muted font-medium">{{ t('history_table_fat') }}</p>
          <p class="text-xs font-semibold">{{ option.totals.fat }}g</p>
        </div>
        <div class="text-center">
          <p class="text-xs text-muted font-medium">Kcal</p>
          <p class="text-xs font-semibold">{{ option.totals.kcal }}</p>
        </div>
      </div>

      <!-- Ingredients -->
      <div class="space-y-1">
        <p class="text-xs font-medium text-muted">
          {{ t('ingredients_heading') }}
        </p>
        <div class="flex flex-wrap gap-1.5">
          <span
            v-for="ing in option.ingredients"
            :key="ing.item"
            class="text-2xs px-2 py-0.5 bg-elevated rounded-full text-default"
          >
            {{ ing.quantity }}{{ ing.unit }} {{ ing.item }}
          </span>
        </div>
      </div>

      <!-- Reasoning / Split Info -->
      <div v-if="option.splitRequired || option.reasoning" class="pt-1">
        <div
          v-if="option.splitRequired"
          class="p-2 bg-amber-50 dark:bg-amber-950/20 rounded border border-amber-100 dark:border-amber-900/50 flex items-start gap-2"
        >
          <UIcon name="i-lucide-alert-triangle" class="size-3.5 text-amber-500 mt-0.5 shrink-0" />
          <p class="text-2xs text-amber-700 dark:text-amber-400 leading-tight">
            <strong>{{ t('target_exceeds') }}</strong>
            {{
              t('target_capped', { carbs: option.totals.carbs, debt: option.postWorkoutDebtCarbs })
            }}
          </p>
        </div>
        <p v-else-if="option.reasoning" class="text-2xs text-muted leading-relaxed">
          {{ option.reasoning }}
        </p>
      </div>
    </div>

    <!-- Selection Indicator -->
    <div
      v-if="selected"
      class="absolute -top-2 -right-2 size-6 bg-primary-500 rounded-full flex items-center justify-center text-white border-2 border-white dark:border-gray-900 shadow-sm"
    >
      <UIcon name="i-lucide-check" class="size-4" />
    </div>
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('nutrition')
  defineProps<{
    option: any
    selected?: boolean
  }>()

  defineEmits(['select'])
</script>
