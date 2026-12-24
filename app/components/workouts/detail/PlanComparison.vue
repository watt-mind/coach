<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const props = defineProps<{ adherence: any }>()

  const { t } = useTranslate('workout')

  const deviations = computed(() =>
    (props.adherence.deviations || []).filter(
      (item: any) => typeof item?.deviation === 'string' && item.deviation.length > 0
    )
  )
</script>

<template>
  <div class="space-y-6">
    <p v-if="adherence.summary" class="max-w-prose text-base leading-relaxed text-default">
      {{ adherence.summary }}
    </p>

    <div v-if="deviations.length">
      <h4 class="text-sm font-semibold text-highlighted">{{ t('adherence_deviations') }}</h4>
      <ul class="mt-2 grid grid-cols-1 gap-x-10 gap-y-4 md:grid-cols-2">
        <li v-for="(item, index) in deviations" :key="index" class="text-sm">
          <div class="flex items-baseline justify-between gap-3">
            <span class="font-medium text-highlighted">{{ item.metric }}</span>
            <span class="font-medium tabular-nums text-highlighted">{{ item.deviation }}</span>
          </div>
          <p class="tabular-nums text-muted">
            {{ t('adherence_planned') }} {{ item.planned }} · {{ t('adherence_actual') }}
            {{ item.actual }}
          </p>
          <p class="mt-1 leading-relaxed text-toned">{{ item.impact }}</p>
        </li>
      </ul>
    </div>

    <div v-if="adherence.recommendations?.length">
      <h4 class="text-sm font-semibold text-highlighted">{{ t('adherence_corrections') }}</h4>
      <ul class="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-toned">
        <li v-for="(item, index) in adherence.recommendations" :key="index">{{ item }}</li>
      </ul>
    </div>
  </div>
</template>
