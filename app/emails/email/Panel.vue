<script setup lang="ts">
  import { EHeading, ESection } from 'vue-email'

  defineProps<{ label?: string }>()
</script>

<template>
  <ESection
    class="cw-panel"
    style="
      margin: 0 0 16px;
      padding: 16px 20px 4px;
      background-color: #f5f7f3;
      border-radius: 10px;
      border-collapse: separate;
    "
  >
    <EHeading
      v-if="label"
      as="h2"
      class="cw-strong"
      style="margin: 0 0 6px; font-size: 14px; line-height: 1.5; font-weight: 600; color: #1f2923"
    >
      {{ label }}
    </EHeading>
    <slot />
  </ESection>
</template>
