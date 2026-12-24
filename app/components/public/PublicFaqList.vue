<script setup lang="ts">
  import PublicRichText from './PublicRichText.vue'

  defineProps<{ items: Array<{ id?: string; question: string; answer: string }> }>()
</script>

<template>
  <div>
    <details
      v-for="item in items"
      :key="item.id || item.question"
      class="group border-t border-default last:border-b"
    >
      <summary
        class="flex cursor-pointer list-none items-start justify-between gap-5 py-5 text-lg leading-snug font-semibold text-highlighted [&::-webkit-details-marker]:hidden"
      >
        <span class="min-w-0 break-words">{{ item.question }}</span>
        <UIcon
          name="i-ph-plus-bold"
          class="mt-1 size-4.5 shrink-0 text-primary transition-transform group-open:rotate-45"
        />
      </summary>
      <PublicRichText :text="item.answer" class="pb-5" />
    </details>
  </div>
</template>
