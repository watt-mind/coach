<template>
  <component
    :is="clickable ? 'button' : 'div'"
    :type="clickable ? 'button' : undefined"
    class="block w-full text-left"
    :class="[
      !flat && 'rounded-xl border border-default bg-default p-4',
      clickable && 'transition-colors hover:border-accented hover:bg-muted'
    ]"
  >
    <div class="mb-1 flex items-center gap-2" :class="!flat && 'justify-between'">
      <span class="min-w-0 text-sm text-muted">{{ label }}</span>
      <slot name="icon">
        <UIcon v-if="icon" :name="icon" class="size-4 shrink-0 text-primary" />
      </slot>
    </div>
    <template v-if="loading">
      <USkeleton class="h-8 w-16" />
      <USkeleton v-if="$slots.default" class="mt-1 h-4 w-24 max-w-full" />
    </template>
    <div v-else class="flex flex-wrap items-baseline gap-x-1">
      <span class="text-2xl font-semibold text-highlighted tabular-nums">{{ value }}</span>
      <span v-if="unit" class="text-sm text-muted">{{ unit }}</span>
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
    /** Without its own box, for use inside a card. */
    flat?: boolean
  }>()
</script>
