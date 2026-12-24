<template>
  <p v-if="data?.garmin" class="mt-1 text-xs text-muted">{{ t('garmin_data_credit') }}</p>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  // Goes right under the page title: Garmin's API brand guidelines ask for this credit on every
  // view that combines its data with other data or derives results from it.
  const { t } = useTranslate('common')

  const { data } = useFetch<{ garmin: boolean }>('/api/profile/data-credits', {
    key: 'data-credits',
    lazy: true,
    server: false
  })
</script>
