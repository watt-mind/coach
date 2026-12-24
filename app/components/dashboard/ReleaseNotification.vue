<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { h } from 'vue'

  const { t } = useTranslate('dashboard')

  const {
    hasNewRelease,
    currentReleaseContent,
    isReleaseModalOpen,
    checkForNewRelease,
    markAsSeen,
    openReleaseModal
  } = useReleaseNotes()

  // Custom components to override default Prose components and force small text
  const components = {
    h1: (props: any, { slots }: any) =>
      h('h1', { ...props, class: 'text-lg font-semibold my-2' }, slots.default?.()),
    h2: (props: any, { slots }: any) =>
      h('h2', { ...props, class: 'text-base font-semibold my-2' }, slots.default?.()),
    h3: (props: any, { slots }: any) =>
      h('h3', { ...props, class: 'text-sm font-semibold my-1' }, slots.default?.()),
    p: (props: any, { slots }: any) =>
      h('p', { ...props, class: 'text-sm my-2 leading-relaxed' }, slots.default?.()),
    li: (props: any, { slots }: any) =>
      h('li', { ...props, class: 'text-sm my-0.5' }, slots.default?.()),
    ul: (props: any, { slots }: any) =>
      h('ul', { ...props, class: 'list-disc list-inside my-2' }, slots.default?.()),
    ol: (props: any, { slots }: any) =>
      h('ol', { ...props, class: 'list-decimal list-inside my-2' }, slots.default?.())
  }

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
        <!-- We use a div wrapper but rely on explicit component overrides for styling -->
        <div class="max-w-none text-default">
          <MDC :value="currentReleaseContent || ''" :components="components" />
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

<style scoped>
  /* Scoped styles can still be useful for other elements, but MDC components are now handled by render functions */
</style>
