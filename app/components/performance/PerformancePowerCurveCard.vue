<template>
  <UCard
    :ui="{
      root: 'rounded-xl ',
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
            class="text-base font-semibold text-highlighted group-hover:text-muted transition-colors"
          >
            {{ t('power_curve_heading') }}
          </h2>
        </button>
        <div class="flex w-full items-center gap-2 sm:w-auto">
          <USelectMenu
            v-model="scope"
            :items="scopeOptions"
            value-key="value"
            label-key="label"
            class="min-w-0 flex-1 sm:w-52 sm:flex-none"
            size="xs"
            color="neutral"
            variant="outline"
          />
          <USelect
            v-model="period"
            :items="periodOptions"
            class="min-w-0 flex-1 sm:w-36 sm:flex-none"
            size="xs"
            color="neutral"
            variant="outline"
          />
          <UButton
            :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
            icon="i-ph-gear-six-bold"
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
            <UIcon name="i-ph-lightning-bold" class="size-5 shrink-0 text-muted" />
            <div>
              <h3 class="text-base font-semibold text-highlighted">
                {{ t('power_curve_heading') }}
              </h3>
              <p class="text-xs text-muted font-medium">
                {{ t('power_curve_meaning') }}
              </p>
            </div>
          </div>

          <div class="p-4 rounded-xl">
            <p class="text-sm leading-relaxed text-default font-medium">
              {{ t('power_curve_explainer_summary') }}
            </p>
          </div>

          <div class="p-4 rounded-xl">
            <p class="text-sm leading-relaxed text-default font-medium">
              {{ t('power_curve_freshness_intro') }}
              <span class="font-semibold text-info"> {{ t('power_curve_fresh') }}</span>
              (0-30d),
              <span class="font-semibold text-warning"> {{ t('power_curve_aging') }}</span>
              (31-90d),
              <span class="font-semibold text-error"> {{ t('power_curve_stale') }}</span> (90d+).
            </p>
          </div>

          <div class="p-4 bg-muted rounded-xl">
            <p class="text-xs text-toned leading-relaxed">
              {{ t('power_curve_tip') }}
            </p>
          </div>

          <div class="flex justify-end pt-2">
            <UButton
              color="neutral"
              variant="outline"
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
