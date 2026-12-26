<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  defineProps<{ items: any[] }>()

  const { t } = useTranslate('nutrition')
  const { formatRelative } = useCoachingRelativeTime()

  const MEAL_ICONS: Record<string, string> = {
    breakfast: 'i-ph-coffee-bold',
    lunch: 'i-ph-sun-bold',
    dinner: 'i-ph-moon-bold'
  }
</script>

<template>
  <ul v-if="items.length" class="divide-y divide-default">
    <li v-for="item in items" :key="item.id" class="flex items-center gap-3 py-3">
      <UIcon
        :name="MEAL_ICONS[item.mealType] ?? 'i-ph-orange-bold'"
        class="size-5 shrink-0 text-dimmed"
      />
      <div class="min-w-0 flex-1">
        <p class="truncate text-sm font-medium text-highlighted">
          {{
            item.entryType === 'HYDRATION' && item.name === 'Water'
              ? t('history_table_water')
              : item.name
          }}
        </p>
        <p class="text-xs text-muted">{{ formatRelative(new Date(item.loggedAt)) }}</p>
      </div>
      <div class="text-right">
        <p class="text-sm font-semibold tabular-nums text-highlighted">{{ item.carbs }} g</p>
        <p class="text-xs text-muted">
          {{
            item.absorptionProgress === 100
              ? t('absorbed')
              : t('percent_absorbed', { percent: item.absorptionProgress })
          }}
        </p>
      </div>
    </li>
  </ul>
  <p v-else class="text-sm text-muted">{{ t('no_recent_items') }}</p>
</template>
