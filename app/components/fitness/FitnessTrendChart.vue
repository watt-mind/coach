<template>
  <UCard v-if="settings.visible !== false" :ui="{ root: 'rounded-xl ', body: 'p-4 sm:p-6' }">
    <template #header>
      <div class="flex items-center justify-between">
        <h3 class="text-base font-semibold text-highlighted">
          {{ title }}
        </h3>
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
    </template>

    <div v-if="loading" class="h-[240px] flex items-center justify-center">
      <USkeleton class="h-full w-full" />
    </div>
    <div v-else class="h-[240px]">
      <ClientOnly>
        <component
          :is="settings.type === 'bar' ? Bar : Line"
          :key="`chart-${metricKey}-${settings.type}`"
          :data="data"
          :options="options"
          :plugins="plugins"
          :height="240"
        />
      </ClientOnly>
    </div>
  </UCard>
</template>

<script setup lang="ts">
  import { Line, Bar } from 'vue-chartjs'

  defineProps<{
    metricKey: string
    title: string
    loading: boolean
    data: any
    options: any
    settings: any
    plugins?: any[]
  }>()

  defineEmits(['settings'])
</script>
