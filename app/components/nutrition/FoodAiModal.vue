<template>
  <UModal
    v-model:open="isOpen"
    :title="t('ai_logger_title')"
    :ui="{
      content: 'z-[9999]',
      overlay: 'z-[9998]'
    }"
    :description="t('ai_logger_desc')"
  >
    <template #header>
      <div class="flex items-center justify-between w-full">
        <h3 class="text-base font-semibold text-highlighted flex items-center gap-2">
          <UIcon name="i-ph-sparkle-bold" class="w-5 h-5 text-primary" />
          {{ t('ai_logger_title') }}
        </h3>
        <UButton
          :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
          color="neutral"
          variant="ghost"
          icon="i-ph-x-bold"
          @click="
            () => {
              isOpen = false
            }
          "
        />
      </div>
    </template>

    <template #body>
      <div class="space-y-4">
        <p class="text-xs text-muted font-medium">
          {{ t('ai_logger_intro') }}
        </p>

        <UTextarea
          v-model="query"
          :aria-label="t('ai_logger_placeholder')"
          :placeholder="t('ai_logger_placeholder')"
          :rows="4"
          :maxlength="2000"
          class="w-full"
          autofocus
        />

        <div class="flex items-center gap-2">
          <span class="text-xs font-medium text-muted">{{ t('target_meal') }}</span>
          <USelect
            v-model="mealType"
            :aria-label="t('target_meal')"
            :items="mealTypes"
            size="xs"
            color="neutral"
            variant="soft"
          />
        </div>

        <div v-if="error" class="p-3 bg-error/5 rounded-lg">
          <p class="text-xs text-error font-semibold">{{ error }}</p>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-end gap-2 w-full">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              isOpen = false
            }
          "
        >
          {{ $t({ key: 'library_cancel', ns: 'common' }) }}
        </UButton>
        <UButton
          color="primary"
          icon="i-ph-sparkle-bold"
          :loading="loading"
          :disabled="!query.trim()"
          @click="
            () => {
              void onLog()
            }
          "
        >
          <span class="hidden sm:inline">{{ t('log_with_ai') }}</span>
          <span class="sm:hidden">{{ t('log_short') }}</span>
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('nutrition')
  const { showQuotaPaywall } = useQuotaPaywall()
  const props = defineProps<{
    nutritionId?: string
    date: string
    initialContext?: {
      targetCarbs?: number
      windowType?: string
      item?: string | null
      mealType?: string
    } | null
  }>()

  const emit = defineEmits(['updated'])

  const isOpen = defineModel<boolean>('open', { default: false })
  const loading = ref(false)
  const query = ref('')
  const error = ref<string | null>(null)
  const mealType = ref('breakfast')

  watch(isOpen, (newValue) => {
    if (newValue) {
      error.value = null
      if (props.initialContext) {
        mealType.value = props.initialContext.mealType || 'breakfast'
        if (props.initialContext.targetCarbs) {
          if (props.initialContext.item) {
            query.value = `My coach recommended "${props.initialContext.item}" (${props.initialContext.targetCarbs}g carbs) for my ${props.initialContext.windowType || 'fueling window'}. Can you give me the exact portion sizes or a similar recipe?`
          } else {
            query.value = `I need to eat ${props.initialContext.targetCarbs}g of carbs for my ${props.initialContext.windowType || 'fueling window'}. Suggest something.`
          }
        } else {
          query.value = ''
        }
      } else {
        query.value = ''
        mealType.value = 'breakfast'
      }
    }
  })

  const mealTypes = computed(() => [
    { label: t.value('meal_breakfast'), value: 'breakfast' },
    { label: t.value('meal_lunch'), value: 'lunch' },
    { label: t.value('meal_dinner'), value: 'dinner' },
    { label: t.value('meal_snacks'), value: 'snacks' }
  ])

  async function onLog() {
    if (!query.value.trim()) return
    loading.value = true
    error.value = null

    try {
      const res = await ($fetch as any)(`/api/nutrition/${props.nutritionId || props.date}/log`, {
        method: 'POST',
        body: {
          query: query.value,
          mealType: mealType.value
        }
      })

      if (res.success) {
        isOpen.value = false
        emit('updated')
      } else {
        error.value = res.message || t.value('ai_parse_error')
      }
    } catch (e: any) {
      if ((e?.statusCode ?? e?.status) === 429) {
        await showQuotaPaywall({ operation: 'nutrition_log', reason: 'quota_exceeded' })
        return
      }
      error.value = serverError(e) || t.value('ai_coach_error')
    } finally {
      loading.value = false
    }
  }
</script>
