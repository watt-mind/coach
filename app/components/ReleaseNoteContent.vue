<script setup lang="ts">
  import { defineComponent, h } from 'vue'

  defineProps<{ content: string }>()

  // Every release has the same headings ("New", "Fixed"), so they get no id and no link to one.
  const heading = defineComponent({
    inheritAttrs: false,
    setup:
      (_, { slots }) =>
      () =>
        h('h3', { class: 'mt-6 mb-2 font-semibold text-highlighted' }, slots.default?.())
  })
</script>

<template>
  <!-- The notes are only written in English. -->
  <MDC v-slot="{ body }" :value="content">
    <MDCRenderer v-if="body" :body="body" :components="{ h3: heading }" lang="en" />
  </MDC>
</template>
