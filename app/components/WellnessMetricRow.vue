<template>
  <div class="flex justify-between py-3 border-b border-default last:border-0 group">
    <span class="text-xs font-medium text-muted group-hover:text-default transition-colors">
      {{ label }}
    </span>
    <div class="text-right">
      <div class="text-sm font-semibold text-highlighted" :class="valueClass">
        {{ value }}
      </div>
      <div v-if="subLabel" class="text-xs font-medium text-muted mt-0.5">
        {{ subLabel }}
      </div>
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
