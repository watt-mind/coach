<script setup lang="ts">
  import { ref, useId } from 'vue'

  defineProps<{
    value: string
  }>()

  // MDC names its cache after the first text it gets. Two answers that start streaming with the same
  // words would share one, and show each other's text.
  const cacheKey = `chat-text-${useId()}`

  const renderError = ref(false)

  onErrorCaptured((error) => {
    console.warn('[ChatMdcContent] MDC render failed, falling back to plain text:', error)
    renderError.value = true
    return false
  })
</script>

<template>
  <pre
    v-if="renderError"
    class="whitespace-pre-wrap break-words font-sans text-sm leading-7 text-inherit"
    >{{ value }}</pre>
  <MDC v-else :value="value" :cache-key="cacheKey" />
</template>
