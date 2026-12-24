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
        icon="i-ph-megaphone-bold"
        color="neutral"
        variant="ghost"
        size="sm"
        :aria-label="t('navbar_whats_new')"
        @click="
          () => {
            void openReleaseModal()
          }
        "
      >
      </UButton>
      <!-- Notification Badge -->
      <span class="absolute right-1 top-1 block size-2 rounded-full bg-error" />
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
          <UIcon name="i-ph-megaphone-bold" class="w-6 h-6 text-muted" />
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
            variant="outline"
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
