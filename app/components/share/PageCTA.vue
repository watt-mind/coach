<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('share')
  const localePath = useLocalePath()
</script>

<template>
  <section class="public-section border-t border-default bg-default">
    <div class="public-wrap">
      <h2 class="public-heading max-w-[20ch]">{{ t('cta_subheadline') }}</h2>
      <p class="public-lead mt-4">{{ t('cta_note') }}</p>
      <div class="mt-8 flex flex-col gap-3 sm:flex-row">
        <UButton :to="localePath('/')" size="xl" class="min-h-11 justify-center">
          {{ t('cta_start') }}
        </UButton>
        <UButton
          to="https://coachwatts.com"
          target="_blank"
          size="xl"
          color="neutral"
          variant="outline"
          class="min-h-11 justify-center"
        >
          {{ t('cta_how') }}
        </UButton>
      </div>
    </div>
  </section>
</template>
