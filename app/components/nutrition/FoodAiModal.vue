<template>
  <UModal v-model:open="isOpen" :title="t('ai_logger_title')" :description="t('ai_logger_desc')">
    <template #body>
      <div class="space-y-4">
        <UTextarea
          v-model="query"
          :aria-label="t('ai_logger_placeholder')"
          :placeholder="t('ai_logger_placeholder')"
          :rows="4"
          :maxlength="2000"
          class="w-full"
          :disabled="loading"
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
            :disabled="loading"
            @update:model-value="mealChosen = true"
          />
        </div>

        <div v-if="error" class="p-3 bg-error/5 rounded-lg">
          <p class="text-xs text-error font-semibold">{{ error }}</p>
        </div>
      </div>
    </template>

    <template #footer>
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
      /** Opened from a meal, so `mealType` is the athlete's choice and not a default */
      mealChosen?: boolean
    } | null
  }>()

  const emit = defineEmits(['updated'])

  const isOpen = defineModel<boolean>('open', { default: false })
  const loading = ref(false)
  const query = ref('')
  const error = ref<string | null>(null)
  const mealType = ref('breakfast')
  const mealChosen = ref(false)
  // Sending the same entry again after a lost answer must not log it twice
  let entryId = ''
  // Counts the openings, so that a late answer leaves the dialog opened after it alone
  let session = 0
  const toast = useToast()

  watch(isOpen, (newValue) => {
    if (newValue) {
      session++
      loading.value = false
      error.value = null
      mealChosen.value = props.initialContext?.mealChosen ?? false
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

  watch(
    [isOpen, query, mealType, mealChosen],
    () => {
      entryId = crypto.randomUUID()
    },
    { flush: 'sync' }
  )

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
    const submitted = session
    const isSameDialog = () => session === submitted
    const fail = (message: string) => {
      if (isSameDialog() && isOpen.value) error.value = message
      else toast.add({ title: t.value('save_failed'), description: message, color: 'error' })
    }

    try {
      const res = await ($fetch as any)(`/api/nutrition/${props.nutritionId || props.date}/log`, {
        method: 'POST',
        body: {
          query: query.value,
          mealType: mealType.value,
          mealChosen: mealChosen.value,
          entryId
        }
      })

      if (res.success) {
        if (isSameDialog()) isOpen.value = false
        emit('updated')
      } else {
        fail(res.message || t.value('ai_parse_error'))
      }
    } catch (e: any) {
      if ((e?.statusCode ?? e?.status) === 429) {
        await showQuotaPaywall({ operation: 'nutrition_log', reason: 'quota_exceeded' })
        return
      }
      fail(serverError(e) || t.value('ai_coach_error'))
    } finally {
      if (isSameDialog()) loading.value = false
    }
  }
</script>
