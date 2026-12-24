<template>
  <UModal
    v-model:open="isOpen"
    :title="t('status_guide_title')"
    :description="t('status_guide_description')"
  >
    <template #content>
      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <h3
              class="text-base font-semibold leading-6 text-gray-900 dark:text-white flex items-center gap-2"
            >
              <UBadge
                :color="statusColor"
                variant="subtle"
                size="sm"
                class="font-black uppercase text-[10px]"
              >
                {{ statusLabel }}
              </UBadge>
              {{ t('status_guide_heading') }}
            </h3>
            <UButton
              :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
              icon="i-heroicons-x-mark"
              color="neutral"
              variant="ghost"
              @click="
                () => {
                  isOpen = false
                }
              "
            />
          </div>
        </template>

        <div class="space-y-6">
          <!-- Status Interpretation -->
          <div class="space-y-3">
            <h4 class="font-bold text-sm text-gray-900 dark:text-white uppercase tracking-wider">
              {{ t('status_guide_meaning') }}
            </h4>
            <div class="p-3 rounded-lg border" :class="statusBgClass">
              <p class="text-sm font-medium leading-relaxed">
                {{ statusExplanation }}
              </p>
            </div>
          </div>

          <!-- How to Read the Chart -->
          <div class="space-y-4">
            <h4 class="font-bold text-sm text-gray-900 dark:text-white uppercase tracking-wider">
              {{ t('status_guide_how_to_read') }}
            </h4>

            <div class="grid grid-cols-1 gap-4">
              <div class="flex gap-3">
                <div class="size-2 rounded-full bg-purple-500 mt-1.5 shrink-0" />
                <div class="space-y-1">
                  <div class="text-sm font-bold text-gray-900 dark:text-white">
                    {{ t('status_guide_hrv_title') }}
                  </div>
                  <p class="text-xs text-muted leading-normal text-gray-500 dark:text-gray-400">
                    {{ t('status_guide_hrv_text') }}
                  </p>
                </div>
              </div>

              <div class="flex gap-3">
                <div
                  class="size-2 rounded-full bg-red-500 border-2 border-dashed border-red-500 mt-1.5 shrink-0 bg-transparent"
                />
                <div class="space-y-1">
                  <div class="text-sm font-bold text-gray-900 dark:text-white">
                    {{ t('status_guide_rhr_title') }}
                  </div>
                  <p class="text-xs text-muted leading-normal text-gray-500 dark:text-gray-400">
                    {{ t('status_guide_rhr_text') }}
                  </p>
                </div>
              </div>

              <div class="flex gap-3">
                <div class="size-2 rounded-md bg-gray-200 dark:bg-gray-800 mt-1.5 shrink-0" />
                <div class="space-y-1">
                  <div class="text-sm font-bold text-gray-900 dark:text-white">
                    {{ t('status_guide_range_title') }}
                  </div>
                  <p class="text-xs text-muted leading-normal text-gray-500 dark:text-gray-400">
                    {{ t('status_guide_range_text', { days: baselineDays }) }}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <!-- Pro Tip -->
          <div
            class="bg-blue-50 dark:bg-blue-900/20 p-3 rounded-lg border border-blue-100 dark:border-blue-800/50"
          >
            <div class="flex items-center gap-2 mb-1">
              <UIcon name="i-heroicons-light-bulb" class="size-4 text-blue-500" />
              <span class="text-xs font-black uppercase text-blue-700 dark:text-blue-400">{{
                t('status_guide_pro_title')
              }}</span>
            </div>
            <p class="text-xs text-blue-800 dark:text-blue-300 italic">
              {{ t('status_guide_pro_text') }}
            </p>
          </div>
        </div>

        <template #footer>
          <div class="flex justify-end">
            <UButton
              color="primary"
              @click="
                () => {
                  isOpen = false
                }
              "
            >
              {{ t('status_guide_ack') }}
            </UButton>
          </div>
        </template>
      </UCard>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('fitness')

  const props = defineProps<{
    status: string
    statusColor: 'error' | 'info' | 'success' | 'primary' | 'secondary' | 'warning' | 'neutral'
    baselineDays: number
    hrv: number
    baseline: number
  }>()

  const isOpen = defineModel<boolean>('open', { default: false })

  const statusBgClass = computed(() => {
    if (props.statusColor === 'success')
      return 'bg-green-50 dark:bg-green-900/10 border-green-100 dark:border-green-800/50 text-green-800 dark:text-green-300'
    if (props.statusColor === 'error')
      return 'bg-red-50 dark:bg-red-900/10 border-red-100 dark:border-red-800/50 text-red-800 dark:text-red-300'
    return 'bg-yellow-50 dark:bg-yellow-900/10 border-yellow-100 dark:border-yellow-800/50 text-yellow-800 dark:text-yellow-300'
  })

  const statusLabel = computed(() => {
    const labels: Record<string, string> = {
      Balanced: t.value('status_balanced'),
      Optimal: t.value('status_optimal'),
      Strained: t.value('status_strained')
    }
    return labels[props.status] || props.status
  })

  const statusExplanation = computed(() => {
    const values = { hrv: props.hrv, days: props.baselineDays, baseline: props.baseline }
    if (props.status === 'Optimal') {
      return t.value('status_guide_explain_optimal', values)
    }
    if (props.status === 'Strained') {
      return t.value('status_guide_explain_strained', values)
    }
    return t.value('status_guide_explain_balanced')
  })
</script>
