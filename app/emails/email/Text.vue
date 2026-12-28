<script setup lang="ts">
  import { EText } from 'vue-email'

  defineProps<{ muted?: boolean }>()
</script>

<template>
  <EText
    :class="muted ? 'cw-muted' : 'cw-text'"
    :style="{
      margin: '0 0 16px',
      fontSize: muted ? '14px' : '16px',
      lineHeight: '1.6',
      color: muted ? '#535d57' : '#333d37',
      wordBreak: 'break-word'
    }"
  >
    <slot />
  </EText>
</template>
