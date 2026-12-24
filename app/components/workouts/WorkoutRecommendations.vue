<template>
  <div class="space-y-4">
    <h3 class="text-base font-semibold text-highlighted px-1">
      {{ t('recommendations_title') }}
    </h3>

    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
      <UCard
        v-for="(rec, index) in recommendations"
        :key="index"
        class="overflow-hidden transition-all duration-200"
        :class="{
          'bg-error/10 ring-error/25': rec.priority === 'high',
          'bg-warning/10 ring-warning/25': rec.priority === 'medium',
          'bg-elevated ring-default': rec.priority === 'low'
        }"
      >
        <div class="flex items-start gap-4">
          <div class="flex-shrink-0">
            <div
              class="flex items-center justify-center w-8 h-8 rounded-lg ring-1 ring-inset"
              :class="{
                'bg-error/10 text-error ring-error/30': rec.priority === 'high',
                'bg-warning/10 text-warning ring-warning/30': rec.priority === 'medium',
                'bg-elevated text-toned': rec.priority === 'low'
              }"
            >
              <UIcon
                :name="
                  rec.priority === 'high'
                    ? 'i-lucide-triangle-alert'
                    : rec.priority === 'medium'
                      ? 'i-lucide-info'
                      : 'i-lucide-lightbulb'
                "
                class="w-5 h-5"
              />
            </div>
          </div>
          <div class="flex-1 space-y-2">
            <h4
              class="text-sm font-semibold"
              :class="{
                'text-error': rec.priority === 'high',
                'text-warning': rec.priority === 'medium',
                'text-default': rec.priority === 'low'
              }"
            >
              {{ rec.title }}
            </h4>
            <p
              class="text-sm leading-relaxed"
              :class="{
                'text-error': rec.priority === 'high',
                'text-warning': rec.priority === 'medium',
                'text-default': rec.priority === 'low'
              }"
            >
              {{ rec.description }}
            </p>
            <div
              class="pt-2 border-t flex justify-between items-center"
              :class="{
                'border-error/25': rec.priority === 'high',
                'border-warning/25': rec.priority === 'medium',
                'border-default': rec.priority === 'low'
              }"
            >
              <span class="text-xs font-semibold opacity-60">{{ metricLabel(rec.metric) }}</span>
              <span
                class="text-xs font-semibold text-right"
                :class="{
                  'text-error': rec.priority === 'high',
                  'text-warning': rec.priority === 'medium',
                  'text-info': rec.priority === 'low'
                }"
                >{{
                  ['high', 'medium', 'low'].includes(rec.priority)
                    ? t(`recommendations_priority_${rec.priority}`)
                    : rec.priority
                }}</span
              >
            </div>
          </div>
        </div>
      </UCard>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('workout')
  defineProps<{
    recommendations: any[]
  }>()
</script>
