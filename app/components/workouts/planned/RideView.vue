<template>
  <div
    :class="[
      'p-4 sm:p-6 transition-colors',
      isBlueprint
        ? 'bg-default/95 border border-default/80 rounded-3xl shadow-sm'
        : 'bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-100 dark:border-gray-800'
    ]"
  >
    <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-4 gap-2">
      <h3 class="text-lg font-semibold">{{ t('view_power_profile') }}</h3>
      <div class="flex gap-2 w-full sm:w-auto overflow-x-auto pb-1 sm:pb-0">
        <UButton
          size="sm"
          color="neutral"
          variant="ghost"
          icon="i-heroicons-chat-bubble-left-right"
          class="whitespace-nowrap"
          @click="
            () => {
              void $emit('add-messages')
            }
          "
        >
          <span class="hidden sm:inline">{{ t('view_add_messages') }}</span>
          <span class="inline sm:hidden">{{ t('view_messages') }}</span>
        </UButton>
        <UButton
          size="sm"
          color="neutral"
          variant="ghost"
          icon="i-heroicons-eye"
          @click="
            () => {
              void $emit('view')
            }
          "
        >
          {{ t('view_view') }}
        </UButton>
        <UButton
          size="sm"
          color="neutral"
          variant="ghost"
          icon="i-heroicons-adjustments-horizontal"
          @click="
            () => {
              void $emit('adjust')
            }
          "
        >
          {{ t('view_adjust') }}
        </UButton>
        <UButton
          size="sm"
          color="neutral"
          variant="ghost"
          icon="i-heroicons-pencil-square"
          :class="{ 'bg-primary-50 dark:bg-primary-900/20 text-primary': activeTab === 'edit' }"
          @click="
            () => {
              activeTab = activeTab === 'edit' ? 'view' : 'edit'
            }
          "
        >
          {{ t('view_edit') }}
        </UButton>
        <UButton
          size="sm"
          color="neutral"
          variant="ghost"
          icon="i-heroicons-arrow-path"
          :loading="generating"
          @click="
            () => {
              void $emit('regenerate')
            }
          "
        >
          <span class="hidden sm:inline">{{ t('detail_regenerate') }}</span>
          <span class="inline sm:hidden">{{ t('view_redo') }}</span>
        </UButton>
      </div>
    </div>
    <WorkoutChart
      v-model:steps-tab="activeTab"
      :workout="workout"
      :user-ftp="userFtp"
      :sport-settings="sportSettings"
      :allow-edit="allowEdit"
      @save="$emit('save', $event)"
    />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  import WorkoutChart from '~/components/workouts/WorkoutChart.vue'

  const { t } = useTranslate('planned-workout')

  const props = defineProps<{
    workout: any
    userFtp?: number
    sportSettings?: any
    generating?: boolean
    allowEdit?: boolean
    stepsTab?: 'view' | 'edit'
    isBlueprint?: boolean
  }>()

  const emit = defineEmits([
    'add-messages',
    'view',
    'adjust',
    'regenerate',
    'save',
    'update:stepsTab'
  ])

  const activeTab = computed({
    get: () => props.stepsTab || 'view',
    set: (val) => emit('update:stepsTab', val)
  })
</script>
