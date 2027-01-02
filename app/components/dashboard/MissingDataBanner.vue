<template>
  <div
    v-if="!isClosed && missingFields.length > 0"
    class="border border-default bg-default px-4 py-3 rounded-xl sm:pl-5"
  >
    <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
      <div class="flex items-start gap-2">
        <div class="shrink-0">
          <UIcon name="i-ph-warning-bold" class="w-5 h-5 text-warning" />
        </div>
        <div>
          <h3 class="text-sm font-semibold text-highlighted">
            {{ t('profile_banner_title') }}
          </h3>
          <p class="mt-0.5 text-sm text-muted">
            {{ t('profile_banner_missing_prefix') }}
            <span class="font-medium text-highlighted">{{ missingFieldsList }}</span>{{
              t('profile_banner_missing_suffix')
            }}
          </p>
        </div>
      </div>
      <div class="flex items-center gap-2 shrink-0 self-end sm:self-center">
        <UButton to="/profile/settings?complete=1" color="neutral" variant="outline" size="sm">
          {{ t('profile_banner_button') }}
        </UButton>
        <UButton
          :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
          color="neutral"
          variant="ghost"
          size="sm"
          icon="i-ph-x-bold"
          @click="dismiss"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { MISSING_PROFILE_FIELD_GUIDES } from '~/utils/missing-profile-fields'

  const { t } = useTranslate('dashboard')
  const { t: tp } = useTranslate('profile')

  const props = defineProps<{
    missingFields: string[]
  }>()

  const { isClosed, close: dismiss } = useClosedNotice('missing-profile', {
    wasClosedBefore: () => Boolean(localStorage.getItem('profile-banner-dismissed'))
  })

  // The server sends these names in English.
  const fieldTranslationMap: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(MISSING_PROFILE_FIELD_GUIDES).map(([field, guide]) => [field, guide.titleKey])
    ),
    sex: 'basic_form_sex',
    dob: 'basic_form_dob',
    weight: 'basic_body_metrics_weight',
    height: 'basic_body_metrics_height',
    restingHr: 'basic_personal_info_resting_hr', // Added to profile.json below if missing
    maxHr: 'basic_personal_info_max_hr',
    lthr: 'basic_personal_info_lthr'
  }

  const missingFieldsList = computed(() => {
    if (props.missingFields.length === 0) return ''

    const translatedFields = props.missingFields.map((field) => {
      const key = fieldTranslationMap[field]
      return key ? tp.value(key) : field
    })

    if (translatedFields.length === 1) return translatedFields[0]

    // Simple join for now, could use a localized join helper if needed
    const last = translatedFields[translatedFields.length - 1]
    const others = translatedFields.slice(0, -1).join(', ')
    return `${others} & ${last}`
  })
</script>
