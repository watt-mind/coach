<template>
  <UAlert
    color="warning"
    variant="soft"
    icon="i-ph-warning-bold"
    :title="t('missing_fields_guide_title')"
    :close="
      dismissible
        ? {
            color: 'neutral',
            variant: 'ghost',
            size: 'sm'
          }
        : false
    "
    @update:open="handleDismiss"
  >
    <template #description>
      <p class="text-sm">
        {{ t('missing_fields_guide_description') }}
      </p>

      <ul class="mt-3 divide-y divide-default border-t border-default">
        <li v-for="item in guideItems" :key="item.field" class="py-3 last:pb-0">
          <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div class="min-w-0 space-y-1">
              <p class="text-sm font-semibold text-highlighted">
                {{ t(item.guide.titleKey) }}
              </p>
              <p class="text-sm leading-relaxed">
                {{ t(item.guide.descriptionKey) }}
              </p>
            </div>

            <UButton
              color="neutral"
              variant="outline"
              size="sm"
              class="shrink-0 self-start"
              icon="i-ph-arrow-right-bold"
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
