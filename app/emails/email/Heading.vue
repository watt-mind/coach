<script setup lang="ts">
  import { EHeading } from 'vue-email'
</script>

<template>
  <EHeading
    as="h2"
    class="cw-strong"
    style="margin: 0 0 8px; font-size: 16px; line-height: 1.5; font-weight: 600; color: #1f2923"
  >
    <slot />
  </EHeading>
</template>
