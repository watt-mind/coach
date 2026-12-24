<template>
  <component
    :is="clickable ? 'button' : 'div'"
    :type="clickable ? 'button' : undefined"
    class="block w-full rounded-xl border border-default bg-default p-3 text-left shadow-xs sm:p-4"
    :class="clickable && 'transition-colors hover:border-accented hover:bg-muted/50'"
  >
    <div class="mb-1 flex items-center justify-between gap-2">
      <span class="min-w-0 text-xs font-medium text-muted">{{ label }}</span>
      <slot name="icon">
        <UIcon v-if="icon" :name="icon" class="size-4 shrink-0" :class="iconClass" />
      </slot>
    </div>
    <USkeleton v-if="loading" class="h-8 w-16" />
    <div v-else class="flex flex-wrap items-baseline gap-x-1">
      <span class="text-2xl font-bold tracking-tight text-highlighted tabular-nums">{{
        value
      }}</span>
      <span v-if="unit" class="text-xs font-medium text-muted">{{ unit }}</span>
      <slot name="badge" />
    </div>
    <div
      v-if="$slots.default && !loading"
      class="mt-1 flex items-center gap-1 text-xs font-medium empty:hidden"
    >
      <slot />
    </div>
  </component>
</template>

<script setup lang="ts">
  /** One number with its label: the summary cards at the top of a page. */
  defineProps<{
    label: string
    value: string | number
    unit?: string
    icon?: string
    iconClass?: string
    loading?: boolean
    clickable?: boolean
  }>()
</script>
