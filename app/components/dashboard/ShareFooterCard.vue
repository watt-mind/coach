<template>
  <div class="px-4 sm:px-0">
    <div
      class="rounded-xl border border-default bg-default/70 px-4 py-3 shadow-sm backdrop-blur-sm"
    >
      <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div class="min-w-0">
          <div class="mb-1 flex items-center gap-2 text-xs font-medium text-muted">
            <UIcon name="i-heroicons-heart" class="h-3.5 w-3.5" />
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
          icon="i-heroicons-share"
          class="shrink-0 font-medium"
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

    <DashboardShareCoachWattsModal v-model:open="isOpen" />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('dashboard')
  const isOpen = ref(false)
</script>
