<script setup lang="ts">
  import { renderSafeMarkdown } from '~/utils/publicRichText'

  const props = defineProps<{ text?: string | null }>()
  const html = computed(() => renderSafeMarkdown(props.text))
</script>

<template>
  <!-- eslint-disable vue/no-v-html -->
  <div
    class="prose max-w-[68ch] break-words text-default dark:prose-invert prose-headings:font-semibold prose-headings:text-highlighted prose-strong:font-semibold prose-strong:text-highlighted prose-a:text-primary prose-img:rounded-xl"
    v-html="html"
  />
  <!-- eslint-enable vue/no-v-html -->
</template>
