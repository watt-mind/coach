<template>
  <UCard
    :ui="{
      root: 'rounded-xl ',
      body: 'p-4 sm:p-5'
    }"
  >
    <template #header>
      <div class="flex items-center justify-between gap-3">
        <h2 class="text-base font-semibold text-highlighted">
          {{ t('card_relative_effort_8w') }}
        </h2>
        <div class="flex items-center gap-2">
          <div class="w-32">
            <USelect
              v-model="bandPreset"
              :aria-label="$t({ key: 'effort_band', ns: 'a11y' })"
              :items="bandOptions"
              size="xs"
              color="neutral"
              variant="outline"
            />
          </div>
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

    <div class="space-y-4">
      <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div class="sm:max-w-[65%]">
          <p class="text-xl sm:text-2xl font-semibold" :class="statusClass">
            {{ statusTitle }}
          </p>
          <p class="text-sm text-toned mt-1">
            {{ statusMessage }}
          </p>
        </div>

        <div class="grid grid-cols-2 gap-2 sm:w-[270px] shrink-0">
          <div
            v-press
            class="rounded px-3 py-2 cursor-pointer transition-colors hover:bg-muted transition-colors"
            @click="
              () => {
                void $emit('explain', 'week')
              }
            "
          >
            <p class="text-xs text-muted">
              {{ t('card_this_week') }}
            </p>
            <p class="text-lg font-semibold text-highlighted">
              {{ currentScore }}
            </p>
          </div>
          <div
            v-press
            class="rounded px-3 py-2 cursor-pointer transition-colors hover:bg-muted transition-colors"
            @click="
              () => {
                void $emit('explain', 'range')
              }
            "
          >
            <p class="text-xs text-muted">
              {{ t('card_expected') }}
            </p>
            <p class="text-lg font-semibold text-highlighted">
              {{ rangeLabel }}
            </p>
            <p class="text-2xs text-muted mt-0.5">{{ bandLabel }}</p>
          </div>
        </div>
      </div>

      <div class="h-[220px]">
        <ClientOnly>
          <Line
            :key="`relative-effort-${settings?.type}-${settings?.yScale}-${settings?.showLabels}`"
            :data="chartData"
            :options="chartOptions"
            :plugins="plugins"
            :height="220"
          />
        </ClientOnly>
      </div>
    </div>
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  import { Line } from 'vue-chartjs'

  const { t } = useTranslate('workout')

  const props = defineProps<{
    chartData: any
    chartOptions: any
    settings: any
    plugins: any[]
    statusClass: string
    statusTitle: string
    statusMessage: string
    currentScore: number
    rangeLabel: string
    bandLabel: string
    bandOptions: any[]
  }>()

  const bandPreset = defineModel<string>('bandPreset')

  defineEmits(['settings', 'explain'])
</script>
