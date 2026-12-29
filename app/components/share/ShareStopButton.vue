<template>
  <div v-if="confirming" class="space-y-2">
    <p class="text-sm text-default">{{ t('stop_confirm') }}</p>
    <div class="flex flex-wrap gap-2">
      <UButton
        color="error"
        :loading="loading"
        @click="
          () => {
            emit('stop')
          }
        "
      >
        {{ t('stop_button') }}
      </UButton>
      <UButton
        color="neutral"
        variant="outline"
        :disabled="loading"
        @click="
          () => {
            confirming = false
          }
        "
      >
        {{ $t({ key: 'common_cancel', ns: 'common' }) }}
      </UButton>
    </div>
  </div>
  <UButton
    v-else
    color="error"
    variant="ghost"
    icon="i-ph-link-break-bold"
    :aria-label="name ? `${t('stop_button')}: ${name}` : undefined"
    @click="
      () => {
        confirming = true
      }
    "
  >
    {{ t('stop_button') }}
  </UButton>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  /** Asks once more, because a link that was sent out can't be brought back. */
  defineProps<{
    loading?: boolean
    /** What is shared, for a list with several of these buttons. */
    name?: string
  }>()

  const emit = defineEmits<{ stop: [] }>()

  const { t } = useTranslate('share')
  const confirming = ref(false)
</script>
