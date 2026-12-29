<script setup lang="ts">
  import { EHeading } from 'vue-email'
</script>

<template>
  <EHeading
    class="cw-strong"
    style="
      margin: 0 0 16px;
      font-size: 24px;
      line-height: 1.3;
      font-weight: 600;
      color: #1f2923;
      word-break: break-word;
    "
  >
    <slot />
  </EHeading>
</template>
