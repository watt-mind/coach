<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  const { t } = useTranslate('common')
  const props = defineProps<{ chart?: { toBase64Image: () => string }; name: string }>()
  function download() {
    if (!props.chart) return
    const link = document.createElement('a')
    link.href = props.chart.toBase64Image()
    link.download = props.name + '.png'
    link.click()
  }
</script>
<template>
  <UButton
    :aria-label="t('a11y_download') + ' PNG'"
    :title="t('a11y_download') + ' PNG'"
    icon="i-ph-download-simple-bold"
    color="neutral"
    variant="ghost"
    size="xs"
    class="absolute right-1 bottom-1 z-10 print:hidden"
    @mousedown.stop
    @mouseup.stop
    @touchstart.stop
    @touchend.stop
    @click.stop="download"
  />
</template>
