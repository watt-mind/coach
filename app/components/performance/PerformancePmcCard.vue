<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <div class="mb-2 flex items-center justify-between gap-2">
      <h2 class="text-base font-semibold text-highlighted">
        {{ t('settings_modal_pmc') }}
        <span v-if="note" class="ml-1 text-sm font-normal text-muted">{{ note }}</span>
      </h2>
      <UButton
        :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
        icon="i-ph-gear-six-bold"
        color="neutral"
        variant="ghost"
        size="xs"
        @click="$emit('settings')"
      />
    </div>

    <PMCChart :days="period" :settings="settings" />
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import PMCChart from '~/components/PMCChart.vue'

  const { t } = useTranslate('performance')

  defineProps<{
    settings: any
    period: number | string
    /** Says when the chart covers more than the page's selection. */
    note?: string
  }>()

  defineEmits(['settings'])
</script>
