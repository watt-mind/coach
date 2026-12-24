<script setup lang="ts">
  /** `::alert{type="info"}` in the documentation. */
  const props = withDefaults(defineProps<{ type?: 'info' | 'tip' | 'success' | 'warning' }>(), {
    type: 'info'
  })

  const icon = computed(
    () =>
      ({
        info: 'i-ph-info-bold',
        tip: 'i-ph-lightbulb-bold',
        success: 'i-ph-check-circle-bold',
        warning: 'i-ph-warning-bold'
      })[props.type]
  )
</script>

<template>
  <div class="my-6 flex gap-3 rounded-xl border border-default bg-muted p-4">
    <UIcon
      :name="icon"
      class="mt-1 size-5 shrink-0"
      :class="type === 'warning' ? 'text-warning' : 'text-primary'"
    />
    <div class="min-w-0 *:first:mt-0 *:last:mb-0"><slot /></div>
  </div>
</template>
