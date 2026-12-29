<script setup lang="ts">
  defineProps<{ title: string; saving: boolean }>()
  const open = defineModel<boolean>('open', { required: true })
</script>

<template>
  <UModal v-model:open="open" :title="title" :dismissible="!saving" :close="!saving">
    <template v-if="$slots.body" #body>
      <fieldset class="min-w-0" :disabled="saving" :inert="saving">
        <slot name="body" />
      </fieldset>
    </template>
    <template v-if="$slots.footer" #footer>
      <fieldset class="contents" :disabled="saving">
        <slot name="footer" />
      </fieldset>
    </template>
  </UModal>
</template>
