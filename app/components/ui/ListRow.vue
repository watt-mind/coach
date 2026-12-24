<template>
  <component
    :is="to ? NuxtLink : 'button'"
    v-bind="to ? { to, external, target: external ? '_blank' : undefined } : { type: 'button' }"
    class="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:px-5"
  >
    <span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-toned">
      <UIcon :name="icon" class="size-5" />
    </span>
    <span class="min-w-0 flex-1">
      <span class="block text-sm font-semibold text-highlighted">{{ title }}</span>
      <span v-if="description" class="mt-0.5 block text-sm text-muted">{{ description }}</span>
      <slot />
    </span>
    <UIcon :name="trailingIcon || defaultTrailingIcon" class="size-4 shrink-0 text-dimmed" />
  </component>
</template>

<script setup lang="ts">
  import { NuxtLink } from '#components'

  /** One row of a grouped list: a link when `to` is set, otherwise a button. */
  const props = defineProps<{
    icon: string
    title: string
    description?: string
    to?: string
    external?: boolean
    trailingIcon?: string
  }>()

  const defaultTrailingIcon = computed(() =>
    props.external ? 'i-ph-arrow-square-out-bold' : 'i-ph-caret-right-bold'
  )
</script>
