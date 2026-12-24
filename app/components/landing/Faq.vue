<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('landing')
</script>

<template>
  <section class="public-section bg-default">
    <div class="public-wrap landing-split">
      <h2 class="landing-heading small">{{ t('faq_title') }}</h2>
      <div>
        <details v-for="n in 5" :key="n" class="group border-t border-default last:border-b">
          <summary
            class="flex cursor-pointer list-none items-start justify-between gap-5 py-5 text-[19px] leading-snug font-semibold text-highlighted [&::-webkit-details-marker]:hidden"
          >
            {{ t(`faq_${n}_question`) }}
            <UIcon
              name="i-ph-plus-bold"
              class="mt-1 size-4.5 shrink-0 text-primary transition-transform group-open:rotate-45"
            />
          </summary>
          <p class="max-w-[60ch] pr-10 pb-5.5 text-[17px] text-muted">{{ t(`faq_${n}_answer`) }}</p>
        </details>
      </div>
    </div>
  </section>
</template>
