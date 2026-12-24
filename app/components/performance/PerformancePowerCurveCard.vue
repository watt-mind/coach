<template>
  <UCard
    :ui="{
      root: 'rounded-none sm:rounded-lg shadow-none sm:shadow',
      body: 'p-4 sm:p-6'
    }"
  >
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          class="group text-left"
          :aria-label="t('power_curve_explain_aria')"
          @click="
            () => {
              showExplanation = true
            }
          "
        >
          <h2
            class="text-lg font-semibold text-highlighted group-hover:text-muted transition-colors"
          >
            {{ t('power_curve_heading') }}
          </h2>
          <div class="mt-1 flex items-center gap-1.5">
            <span
              class="h-1 w-1 rounded-full bg-gray-400/80 group-hover:bg-gray-500 transition-colors"
            />
            <span
              class="h-1 w-1 rounded-full bg-gray-400/80 group-hover:bg-gray-500 transition-colors"
            />
            <span
              class="h-1 w-1 rounded-full bg-gray-400/80 group-hover:bg-gray-500 transition-colors"
            />
          </div>
        </button>
        <div class="flex gap-2">
          <USelectMenu
            v-model="scope"
            :items="scopeOptions"
            value-key="value"
            label-key="label"
            class="w-40 sm:w-52"
            size="xs"
            color="neutral"
            variant="outline"
          />
          <USelect
            v-model="period"
            :items="periodOptions"
            class="w-28 sm:w-36"
            size="xs"
            color="neutral"
            variant="outline"
          />
          <UButton
            :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
            icon="i-heroicons-cog-6-tooth"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="
              () => {
                void $emit('settings')
              }
            "
          />
        </div>
      </div>
    </template>
    <PowerCurveChart :days="period" :sport="sport" :tags="tags" :settings="settings" />

    <UModal
      v-model:open="showExplanation"
      :ui="{ content: 'sm:max-w-lg' }"
      :title="t('power_curve_modal_title')"
      :description="t('power_curve_modal_desc')"
    >
      <template #content>
        <div class="p-6 space-y-4">
          <div class="flex items-center gap-3">
            <div class="p-2 rounded-lg bg-blue-50 dark:bg-blue-900/20">
              <UIcon name="i-heroicons-bolt" class="size-5 text-blue-500" />
            </div>
            <div>
              <h3 class="text-base font-semibold text-highlighted">
                {{ t('power_curve_heading') }}
              </h3>
              <p class="text-xs text-muted font-medium">
                {{ t('power_curve_meaning') }}
              </p>
            </div>
          </div>

          <div class="p-4 bg-muted/50 rounded-xl border border-default">
            <p class="text-sm leading-relaxed text-default font-medium">
              {{ t('power_curve_explainer_summary') }}
            </p>
          </div>

          <div class="p-4 bg-muted/50 rounded-xl border border-default">
            <p class="text-sm leading-relaxed text-default font-medium">
              {{ t('power_curve_freshness_intro') }}
              <span class="font-semibold text-blue-500"> {{ t('power_curve_fresh') }}</span>
              (0-30d),
              <span class="font-semibold text-amber-500"> {{ t('power_curve_aging') }}</span>
              (31-90d),
              <span class="font-semibold text-red-500"> {{ t('power_curve_stale') }}</span> (90d+).
            </p>
          </div>

          <div
            class="p-4 bg-primary-50/50 dark:bg-primary-900/10 rounded-xl border border-primary-100 dark:border-primary-900/30"
          >
            <p class="text-xs text-toned leading-relaxed">
              {{ t('power_curve_tip') }}
            </p>
          </div>

          <div class="flex justify-end pt-2">
            <UButton
              color="neutral"
              variant="ghost"
              class="font-semibold text-xs"
              @click="
                () => {
                  showExplanation = false
                }
              "
              >{{ t('power_curve_close') }}</UButton
            >
          </div>
        </div>
      </template>
    </UModal>
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import PowerCurveChart from '~/components/PowerCurveChart.vue'

  const { t } = useTranslate('performance')

  defineProps<{
    settings: any
    scopeOptions: any[]
    periodOptions: any[]
    sport?: string
    tags?: string[]
  }>()

  const scope = defineModel<string>('scope')
  const period = defineModel<number | string>('period')
  const showExplanation = ref(false)

  defineEmits(['settings'])
</script>
