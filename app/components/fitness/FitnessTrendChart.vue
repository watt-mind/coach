<template>
  <component
    :is="fold ? UiFold : 'section'"
    v-if="settings.visible !== false"
    v-bind="
      fold
        ? { title, summary, sectionId: `chart-${metricKey}` }
        : { class: 'rounded-xl border border-default bg-default p-4 sm:p-5' }
    "
  >
    <div class="mb-2 flex items-start justify-between gap-2">
      <div>
        <template v-if="!fold">
          <h2 class="text-base font-semibold text-highlighted">{{ title }}</h2>
          <p v-if="summary" class="text-sm text-muted">{{ summary }}</p>
        </template>
      </div>
      <UButton
        :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
        icon="i-ph-gear-six-bold"
        color="neutral"
        variant="ghost"
        size="xs"
        @click="$emit('settings')"
      />
    </div>

    <USkeleton v-if="loading" class="h-52 w-full sm:h-60" />
    <div v-else class="relative h-52 sm:h-60">
      <ClientOnly>
        <component
          :is="settings.type === 'bar' ? Bar : Line"
          :key="`chart-${metricKey}-${settings.type}`"
          :data="data"
          :options="options"
          :plugins="plugins"
        />
      </ClientOnly>
    </div>
  </component>
</template>

<script setup lang="ts">
  import { Line, Bar } from 'vue-chartjs'
  import UiFold from '~/components/ui/Fold.vue'

  defineProps<{
    metricKey: string
    title: string
    /** The result in a few words. */
    summary?: string
    /** Folded away behind its summary. */
    fold?: boolean
    loading: boolean
    data: any
    options: any
    settings: any
    plugins?: any[]
  }>()

  defineEmits(['settings'])
</script>
