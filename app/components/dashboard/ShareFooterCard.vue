<template>
  <div>
    <div class="border-t border-default px-1 py-4">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div class="min-w-0">
          <div class="mb-1 flex items-center gap-2 text-xs font-medium text-muted">
            <UIcon name="i-ph-heart-bold" class="h-3.5 w-3.5" />
            {{ t('share_footer_title') }}
          </div>
          <p class="text-sm text-toned">
            {{ t('share_footer_desc') }}
          </p>
        </div>

        <UButton
          color="neutral"
          variant="outline"
          size="sm"
          icon="i-ph-share-network-bold"
          class="shrink-0"
          @click="
            () => {
              isOpen = true
            }
          "
        >
          {{ t('share_footer_button') }}
        </UButton>
      </div>
    </div>

    <LazyDashboardShareCoachWattsModal v-if="hasOpened" v-model:open="isOpen" />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('dashboard')
  const isOpen = ref(false)
  const hasOpened = useOpenedOnce(isOpen)
</script>
