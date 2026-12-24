<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('a11y')

  function skip() {
    document.getElementById('main-content')?.focus()
  }
</script>

<template>
  <a href="#main-content" class="skip-link print:hidden" @click.prevent="skip">
    {{ t('skip_to_content') }}
  </a>
</template>
