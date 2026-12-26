<template>
  <div class="space-y-6">
    <!-- Loading State -->
    <div v-if="loading" class="space-y-6">
      <UCard :ui="{ root: 'rounded-xl shadow-none' }">
        <div class="flex items-center justify-between mb-4">
          <div class="space-y-2">
            <USkeleton class="h-8 w-64" />
            <USkeleton class="h-4 w-48" />
          </div>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6">
          <USkeleton v-for="i in 4" :key="i" class="h-16 w-full rounded-lg" />
        </div>
      </UCard>
      <USkeleton class="h-64 w-full rounded-xl" />
    </div>

    <!-- Name, sport and numbers -->
    <section
      v-else-if="template"
      :class="pageTitle && 'rounded-xl border border-default bg-default p-4 sm:p-5'"
    >
      <h1
        v-if="pageTitle"
        class="text-2xl font-semibold tracking-tight text-highlighted break-words"
      >
        {{ template.title }}
      </h1>
      <p class="flex flex-wrap items-center gap-x-2 text-sm text-muted">
        <UIcon :name="getWorkoutIcon(template.type)" class="size-4 shrink-0" />
        <span>{{ activityTypeLabel(template.type) }}</span>
        <template v-if="template.category">
          <span aria-hidden="true">·</span>
          <span>{{ enumLabel(template.category) }}</span>
        </template>
        <template v-if="template.usageCount">
          <span aria-hidden="true">·</span>
          <span>{{ t('preview_used', { count: template.usageCount }) }}</span>
        </template>
      </p>

      <p
        v-if="template.description"
        class="mt-3 max-w-prose text-base break-words whitespace-pre-wrap"
      >
        {{ template.description }}
      </p>

      <dl class="mt-4 flex flex-wrap gap-x-10 gap-y-3 border-t border-default pt-4">
        <div>
          <dt class="text-sm text-muted">{{ t('preview_duration') }}</dt>
          <dd class="text-2xl font-semibold tabular-nums text-highlighted">
            {{ formatDuration(template.durationSec) }}
          </dd>
        </div>
        <div v-if="template.tss">
          <dt class="text-sm text-muted">{{ t('preview_stress') }}</dt>
          <dd class="flex items-baseline gap-1">
            <span class="text-2xl font-semibold tabular-nums text-highlighted">{{
              Math.round(template.tss)
            }}</span>
            <span class="text-sm text-muted">TSS</span>
          </dd>
        </div>
      </dl>
    </section>

    <!-- Structure -->
    <div v-if="template">
      <component
        :is="getWorkoutComponent(template.type)"
        v-if="template.structuredWorkout"
        v-model:steps-tab="activeStepsTab"
        :workout="template"
        :user-ftp="userFtp"
        :sport-settings="sportSettings"
        :generating="generating"
        :allow-edit="allowEdit"
        is-blueprint
        @save="$emit('save', $event)"
        @regenerate="$emit('regenerate')"
        @view="$emit('view')"
        @adjust="$emit('adjust')"
      />

      <div v-else class="rounded-xl border border-dashed border-default bg-muted p-12 text-center">
        <div class="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-muted mb-4">
          <UIcon name="i-ph-chart-bar-bold" class="w-6 h-6 text-muted" />
        </div>
        <component :is="sectionTag" class="text-base font-semibold text-highlighted mb-1">
          {{ t('preview_structure_pending') }}
        </component>
        <p class="text-xs text-muted max-w-xs mx-auto">
          {{ t('preview_structure_pending_desc') }}
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import RideView from '~/components/workouts/planned/RideView.vue'
  import RunView from '~/components/workouts/planned/RunView.vue'
  import SwimView from '~/components/workouts/planned/SwimView.vue'
  import StrengthView from '~/components/workouts/planned/StrengthView.vue'

  const { t } = useTranslate('workout')
  const { enumLabel, activityTypeLabel } = useEnumLabel()

  const props = defineProps<{
    template: any
    userFtp?: number
    /** Thresholds and zones that the targets of the template refer to. */
    sportSettings?: any
    loading?: boolean
    generating?: boolean
    allowEdit?: boolean
    /** The title is the h1 when the preview is the whole page. */
    pageTitle?: boolean
  }>()

  const sectionTag = computed(() => (props.pageTitle ? 'h2' : 'h3'))

  defineEmits<{
    save: [event: unknown]
    regenerate: []
    view: []
    adjust: []
  }>()

  const activeStepsTab = ref<'view' | 'edit'>('view')

  function formatDuration(seconds: number | null | undefined) {
    if (!seconds) return '0m'
    const mins = Math.floor(seconds / 60)
    if (mins >= 60) {
      const h = Math.floor(mins / 60)
      const m = mins % 60
      return m > 0 ? `${h}h ${m}m` : `${h}h`
    }
    return `${mins}m`
  }

  function getWorkoutComponent(type: string) {
    switch (type) {
      case 'Ride':
      case 'VirtualRide':
        return RideView
      case 'Run':
        return RunView
      case 'Swim':
        return SwimView
      case 'Gym':
      case 'WeightTraining':
        return StrengthView
      default:
        return RideView
    }
  }
</script>
