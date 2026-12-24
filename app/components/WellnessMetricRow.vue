<template>
  <div
    class="flex items-baseline justify-between gap-4 py-2 border-b border-default last:border-0 group"
  >
    <span class="text-xs font-medium text-muted group-hover:text-default transition-colors">
      {{ label }}
    </span>
    <div class="flex items-baseline gap-2 text-right">
      <span v-if="subLabel" class="text-xs text-muted">{{ subLabel }}</span>
      <span class="text-sm font-semibold tabular-nums text-highlighted" :class="valueClass">
        {{ value }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
  defineProps<{
    label: string
    value: string | number
    subLabel?: string
    valueClass?: string
  }>()
</script>
