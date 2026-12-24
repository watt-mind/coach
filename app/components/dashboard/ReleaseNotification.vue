<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('dashboard')

  const {
    hasNewRelease,
    currentRelease,
    isReleaseModalOpen,
    checkForNewRelease,
    markAsSeen,
    openReleaseModal
  } = useReleaseNotes()

  onMounted(() => {
    checkForNewRelease()
  })
</script>

<template>
  <ClientOnly>
    <!-- Gift Icon Notification -->
    <div v-if="hasNewRelease" class="relative">
      <UButton
        icon="i-heroicons-gift"
        color="neutral"
        variant="outline"
        size="sm"
        :aria-label="t('navbar_whats_new')"
        class="font-semibold"
        @click="
          () => {
            void openReleaseModal()
          }
        "
      >
        <span class="hidden sm:inline">{{ t('navbar_whats_new') }}</span>
      </UButton>
      <!-- Notification Badge -->
      <span
        class="absolute top-0 right-0 block h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-gray-900 bg-red-500 transform translate-x-1/4 -translate-y-1/4"
      />
    </div>

    <!-- Release Modal -->
    <UModal
      v-model:open="isReleaseModalOpen"
      :ui="{ content: 'sm:max-w-2xl' }"
      :title="t('release_modal_title')"
      :description="t('release_modal_desc')"
    >
      <template #title>
        <div class="flex items-center gap-2">
          <UIcon name="i-heroicons-sparkles" class="w-6 h-6 text-primary-500" />
          {{ t('navbar_whats_new') }}
        </div>
      </template>

      <template #body>
        <div class="max-w-none text-default">
          <template v-if="currentRelease">
            <p v-if="currentRelease.title" class="text-lg font-semibold text-highlighted">
              {{ currentRelease.title }}
            </p>
            <ReleaseNoteContent :content="currentRelease.content" />
          </template>
        </div>
      </template>

      <template #footer>
        <div class="flex w-full flex-wrap items-center justify-end gap-2">
          <UButton
            to="/changelog"
            target="_blank"
            :label="t('release_modal_all')"
            color="neutral"
            variant="link"
            class="mr-auto px-0"
          />
          <UButton
            :label="t('common_close')"
            color="neutral"
            variant="ghost"
            @click="
              () => {
                isReleaseModalOpen = false
              }
            "
          />
          <UButton
            :label="t('release_modal_ack')"
            color="primary"
            @click="
              () => {
                void markAsSeen()
              }
            "
          />
        </div>
      </template>
    </UModal>
  </ClientOnly>
</template>
