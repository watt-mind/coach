<template>
  <UAlert
    color="warning"
    variant="soft"
    icon="i-lucide-triangle-alert"
    :title="t('missing_fields_guide_title')"
    :close="
      dismissible
        ? { color: 'warning', variant: 'link', label: t('missing_fields_guide_dismiss') }
        : false
    "
    @update:open="handleDismiss"
  >
    <template #description>
      <p class="text-sm text-warning">
        {{ t('missing_fields_guide_description') }}
      </p>

      <ul class="mt-4 space-y-3">
        <li
          v-for="item in guideItems"
          :key="item.field"
          class="rounded-xl border border-warning/25 bg-default p-3"
        >
          <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div class="min-w-0 space-y-1">
              <p class="text-sm font-semibold text-warning">
                {{ t(item.guide.titleKey) }}
              </p>
              <p class="text-sm leading-relaxed text-warning">
                {{ t(item.guide.descriptionKey) }}
              </p>
            </div>

            <UButton
              color="warning"
              variant="soft"
              size="sm"
              class="shrink-0 self-start"
              icon="i-lucide-arrow-right"
              trailing
              :label="t('missing_fields_guide_show_me')"
              @click="emit('focus', item.guide.sectionId, item.guide.tab)"
            />
          </div>
        </li>
      </ul>
    </template>
  </UAlert>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import {
    resolveMissingFieldGuides,
    type MissingProfileSectionId
  } from '~/utils/missing-profile-fields'

  const { t } = useTranslate('profile')

  const props = defineProps<{
    missingFields: string[]
    dismissible?: boolean
  }>()

  const emit = defineEmits<{
    focus: [sectionId: MissingProfileSectionId, tab: 'basic' | 'sports']
    dismiss: []
  }>()

  const guideItems = computed(() => resolveMissingFieldGuides(props.missingFields))

  function handleDismiss(open: boolean) {
    if (!open) emit('dismiss')
  }
</script>
