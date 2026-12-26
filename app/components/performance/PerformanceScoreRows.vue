<template>
  <ul class="divide-y divide-default">
    <li v-for="row in rows" :key="row.key">
      <component
        :is="row.clickable ? 'button' : 'div'"
        :type="row.clickable ? 'button' : undefined"
        class="flex min-h-11 w-full items-center gap-3 py-2 text-left"
        :class="row.clickable && 'hover:bg-muted'"
        @click="row.clickable && $emit('select', row.key)"
      >
        <span class="min-w-0 flex-1 text-sm text-default">{{ row.title }}</span>
        <span class="text-xs font-medium" :class="tone(row.score)">{{ word(row.score) }}</span>
        <span class="w-14 text-right text-base font-semibold tabular-nums text-highlighted">
          {{ display(row.score)
          }}<span v-if="row.score" class="text-sm font-normal text-muted">/10</span>
        </span>
        <UIcon
          name="i-ph-caret-right-bold"
          class="size-3.5 text-dimmed"
          :class="!row.clickable && 'invisible'"
        />
      </component>
    </li>
  </ul>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  defineProps<{
    rows: Array<{ key: string; title: string; score?: number | null; clickable?: boolean }>
  }>()

  defineEmits<{ select: [key: string] }>()

  const { t } = useTranslate('performance')

  function display(score?: number | null) {
    if (!score) return '–'
    return formatNumber(score, Number.isInteger(score) ? 0 : 1)
  }

  // Colour only where it asks for attention: a good score needs none.
  function tone(score?: number | null) {
    if (!score || score >= 5) return 'text-muted'
    return score >= 3 ? 'text-warning' : 'text-error'
  }

  function word(score?: number | null) {
    if (!score) return t.value('score_no_data')
    if (score >= 9) return t.value('score_exceptional')
    if (score >= 7) return t.value('score_strong')
    if (score >= 5) return t.value('score_adequate')
    if (score >= 3) return t.value('score_needs_work')
    return t.value('score_poor')
  }
</script>
