<template>
  <UiSaveModal
    v-model:open="isOpen"
    :saving="deleting"
    :title="t('bulk_delete_title')"
    :description="t('bulk_delete_description')"
  >
    <template #body>
      <div class="space-y-4">
        <div v-if="step === 'filter'" class="space-y-4">
          <p class="text-sm text-muted">
            {{ t('bulk_delete_intro') }}
          </p>

          <div class="grid grid-cols-2 gap-4">
            <UFormField :label="t('bulk_delete_start_date')">
              <UInput v-model="filters.startDate" type="date" class="w-full" />
            </UFormField>
            <UFormField :label="t('bulk_delete_end_date')">
              <UInput v-model="filters.endDate" type="date" class="w-full" />
            </UFormField>
          </div>

          <UFormField :label="t('bulk_delete_source')">
            <USelectMenu
              v-model="filters.source"
              :items="sourceOptions"
              value-key="value"
              class="w-full"
            />
          </UFormField>

          <UFormField :label="t('bulk_delete_keyword')">
            <UInput
              v-model="filters.keyword"
              :placeholder="t('bulk_delete_keyword_placeholder')"
              icon="i-ph-magnifying-glass-bold"
              class="w-full"
            />
          </UFormField>
        </div>

        <div v-else-if="step === 'confirm'" class="space-y-4">
          <UAlert
            icon="i-ph-warning-bold"
            color="warning"
            variant="soft"
            :title="t('bulk_delete_confirm_title')"
            :description="t('bulk_delete_confirm_description')"
          />

          <div class="bg-muted rounded-lg p-4 space-y-2">
            <div class="flex justify-between items-center">
              <span class="text-sm font-medium">{{ t('bulk_delete_planned') }}</span>
              <span class="text-sm font-semibold">{{ preview?.counts.plannedWorkouts || 0 }}</span>
            </div>
            <div class="flex justify-between items-center">
              <span class="text-sm font-medium">{{ t('bulk_delete_events') }}</span>
              <span class="text-sm font-semibold">{{ preview?.counts.events || 0 }}</span>
            </div>
            <div class="flex justify-between items-center">
              <span class="text-sm font-medium">{{ t('bulk_delete_notes') }}</span>
              <span class="text-sm font-semibold">{{ preview?.counts.notes || 0 }}</span>
            </div>
            <div class="pt-2 border-t border-default flex justify-between items-center">
              <span class="font-semibold">{{ t('bulk_delete_total') }}</span>
              <span class="font-semibold text-error">{{ preview?.counts.total || 0 }}</span>
            </div>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              void closeModal()
            }
          "
        >
          {{ t('bulk_delete_cancel') }}
        </UButton>

        <div class="contents">
          <UButton
            v-if="step === 'confirm'"
            color="neutral"
            variant="ghost"
            @click="
              () => {
                step = 'filter'
              }
            "
          >
            {{ t('bulk_delete_back') }}
          </UButton>

          <UButton
            v-if="step === 'filter'"
            color="primary"
            :loading="loading"
            @click="
              () => {
                void previewDeletion()
              }
            "
          >
            {{ t('bulk_delete_preview') }}
          </UButton>

          <UButton
            v-if="step === 'confirm'"
            color="error"
            :loading="loading"
            @click="
              () => {
                void executeDeletion()
              }
            "
          >
            {{ t('bulk_delete_delete_count', { count: preview?.counts.total || 0 }) }}
          </UButton>
        </div>
      </div>
    </template>
  </UiSaveModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { createLatestRequest } from '~/utils/latest-request'

  const { t } = useTranslate('workout')

  const props = defineProps<{
    modelValue: boolean
  }>()

  const emit = defineEmits<{
    'update:modelValue': [value: boolean]
    deleted: []
  }>()

  const isOpen = computed({
    get: () => props.modelValue,
    set: (value) => emit('update:modelValue', value)
  })

  const toast = useToast()
  const { serverError } = useServerMessage()
  const { getUserLocalDate } = useFormat()
  const step = ref<'filter' | 'confirm'>('filter')
  const previewing = ref(false)
  const deleting = ref(false)
  const loading = computed(() => previewing.value || deleting.value)
  type Counts = { plannedWorkouts: number; events: number; notes: number; total: number }
  /** What the athlete confirms: these items and no others, whatever the form or calendar says. */
  const preview = ref<{ filters: typeof filters; counts: Counts; ids: unknown } | null>(null)

  /** Tomorrow to next week, by the athlete's calendar. */
  function defaultRange() {
    const daysAhead = (days: number) => {
      const day = getUserLocalDate()
      day.setUTCDate(day.getUTCDate() + days)
      return day.toISOString().slice(0, 10)
    }
    return { startDate: daysAhead(1), endDate: daysAhead(7) }
  }

  const filters = reactive({
    ...defaultRange(),
    source: 'all',
    keyword: ''
  })

  const sourceOptions = computed(() => [
    { label: t.value('bulk_delete_source_all'), value: 'all' },
    { label: t.value('bulk_delete_source_intervals'), value: 'intervals' },
    { label: t.value('bulk_delete_source_local'), value: 'coach-wattz' }
  ])

  const previewRequests = createLatestRequest(() => JSON.stringify(filters))

  function resetPreview() {
    previewRequests.begin()
    previewing.value = false
    step.value = 'filter'
    preview.value = null
  }

  watch(filters, resetPreview)
  watch(isOpen, (open) => {
    if (!open) return
    Object.assign(filters, defaultRange())
    resetPreview()
  })

  function closeModal() {
    isOpen.value = false
  }

  async function previewDeletion() {
    const isLatest = previewRequests.begin()
    const submitted = { ...filters }
    previewing.value = true
    try {
      const res = (await ($fetch as any)('/api/workouts/planned/bulk-delete', {
        method: 'POST',
        body: {
          ...submitted,
          preview: true
        }
      })) as {
        success: boolean
        preview?: boolean
        counts?: Counts
        ids?: unknown
      }
      if (!isLatest()) return
      if (res.counts) {
        preview.value = { filters: submitted, counts: res.counts, ids: res.ids }
        step.value = 'confirm'
      }
    } catch (err: any) {
      if (!isLatest()) return
      toast.add({
        title: t.value('bulk_delete_preview_failed'),
        description: serverError(err) || t.value('bulk_delete_preview_failed_desc'),
        color: 'error'
      })
    } finally {
      if (isLatest()) previewing.value = false
    }
  }

  async function executeDeletion() {
    if (!preview.value || deleting.value) return
    deleting.value = true
    try {
      const res = (await ($fetch as any)('/api/workouts/planned/bulk-delete', {
        method: 'POST',
        // Large deletions also refresh fueling targets for the affected days.
        timeout: 5 * 60_000,
        body: {
          ...preview.value.filters,
          ids: preview.value.ids,
          preview: false
        }
      })) as {
        success: boolean
        preview?: boolean
        deleted?: Counts
        stayInIntervals?: number
      }
      if (res.deleted) {
        const done = t.value('bulk_delete_done_desc', { count: res.deleted.total })
        toast.add({
          title: t.value('bulk_delete_done'),
          description: res.stayInIntervals
            ? `${done} ${t.value('bulk_delete_stay_in_intervals', { count: res.stayInIntervals })}`
            : done,
          color: 'success'
        })

        emit('deleted')
        closeModal()
      }
    } catch (err: any) {
      toast.add({
        title: t.value('bulk_delete_failed'),
        description: serverError(err) || t.value('bulk_delete_failed_desc'),
        color: 'error'
      })
    } finally {
      deleting.value = false
    }
  }
</script>
