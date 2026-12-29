<template>
  <UDashboardPanel id="upload">
    <template #header>
      <UDashboardNavbar
        :ui="{ title: 'hidden!' }"
        :title="t('upload_nav_title', 'Upload Workouts')"
      >
        <template #leading>
          <UiBackButton to="/data" :label="t('upload_back_to_data', 'Back to Data')" />
        </template>
        <template #right>
          <ClientOnly>
            <DashboardTriggerMonitorButton />
          </ClientOnly>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="w-full max-w-3xl mx-auto space-y-8">
        <div class="text-center space-y-4">
          <div class="w-16 h-16 bg-primary/10 rounded-xl flex items-center justify-center mx-auto">
            <UIcon name="i-ph-upload-simple-bold" class="w-8 h-8 text-primary" />
          </div>
          <div class="space-y-1">
            <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
              {{ t('upload_title', 'Upload workout files') }}
            </h1>
          </div>
          <p class="text-sm text-toned max-w-md mx-auto leading-relaxed">
            {{
              t(
                'upload_intro',
                "Directly upload .FIT files from your device. We'll analyze the biometric streams and sync them to your performance history."
              )
            }}
          </p>
        </div>

        <div
          class="flex flex-col items-center justify-center min-h-[300px] border-2 border-dashed border-accented bg-default rounded-xl transition-all duration-300"
          :class="{
            'border-primary bg-primary/10 scale-[0.99]': isDragging
          }"
          @dragover.prevent="isDragging = true"
          @dragleave.prevent="isDragging = false"
          @drop.prevent="handleDrop"
        >
          <input
            ref="fileInput"
            type="file"
            class="hidden"
            accept=".fit"
            multiple
            @change="handleFileSelect"
          />

          <div v-if="selectedFiles.length === 0" class="text-center p-8">
            <UButton
              color="primary"
              variant="solid"
              size="lg"
              @click="
                () => {
                  void fileInput?.click()
                }
              "
            >
              {{ t('upload_select_files', 'Select Files') }}
            </UButton>
            <p class="text-xs text-muted mt-4 font-medium">
              {{ t('upload_drag_hint', 'or drag and drop here') }}
            </p>
          </div>

          <div v-else class="w-full p-6">
            <div class="mb-4">
              <h2 class="text-base font-semibold text-highlighted mb-3">
                {{ t('upload_queue_title', 'Pending Upload Queue') }}
              </h2>
              <div class="max-h-60 overflow-y-auto pr-2 custom-scrollbar divide-y divide-default">
                <div
                  v-for="(file, index) in selectedFiles"
                  :key="index"
                  class="flex items-center justify-between group py-3 first:pt-0 last:pb-0"
                >
                  <div class="flex items-center gap-3 min-w-0">
                    <div
                      class="size-8 rounded-lg bg-default flex items-center justify-center border border-default"
                    >
                      <UIcon name="i-ph-file-text-bold" class="size-4 text-muted" />
                    </div>
                    <div class="min-w-0">
                      <div class="text-xs font-semibold text-highlighted truncate">
                        {{ file.name }}
                      </div>
                      <div class="text-xs text-muted font-medium">
                        {{ formatFileSize(file.size) }}
                      </div>
                    </div>
                  </div>
                  <UButton
                    :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
                    color="neutral"
                    variant="ghost"
                    icon="i-ph-trash-bold"
                    size="xs"
                    :disabled="sentFiles.includes(file)"
                    @click="
                      () => {
                        void removeFile(index)
                      }
                    "
                  />
                </div>
              </div>
            </div>

            <div class="flex items-center justify-between mt-6 pt-6 border-t border-default">
              <div class="flex flex-col">
                <span class="text-xs font-medium text-muted leading-none">{{
                  t('upload_ready_label', 'Ready to Process')
                }}</span>
                <span class="text-xl font-semibold text-highlighted leading-tight">{{
                  sessionCountLabel
                }}</span>
              </div>
              <div class="flex gap-3">
                <UButton
                  color="neutral"
                  variant="ghost"
                  @click="
                    () => {
                      void clearFiles()
                    }
                  "
                  >{{ t('upload_reset', 'Reset') }}</UButton
                >
                <UButton
                  :loading="uploading"
                  color="primary"
                  variant="solid"
                  @click="
                    () => {
                      void uploadFiles()
                    }
                  "
                >
                  {{
                    uploading
                      ? t('upload_submitting', 'Uploading...')
                      : t('upload_submit', 'Upload')
                  }}
                </UButton>
              </div>
            </div>
          </div>
        </div>
        <div
          v-if="uploadResult"
          role="status"
          class="rounded-xl p-6 border transition-all duration-500"
          :class="
            uploadResult.success ? 'bg-success/10 border-success/25' : 'bg-error/10 border-error/25'
          "
        >
          <div class="flex gap-4">
            <div class="flex-shrink-0">
              <div
                class="size-10 rounded-xl flex items-center justify-center"
                :class="
                  uploadResult.success ? 'bg-success/10 text-success' : 'bg-error/10 text-error'
                "
              >
                <UIcon
                  :name="uploadResult.success ? 'i-ph-check-circle-bold' : 'i-ph-x-circle-bold'"
                  class="size-6"
                />
              </div>
            </div>
            <div class="flex-1">
              <h2
                class="text-base font-semibold mb-1"
                :class="uploadResult.success ? 'text-success' : 'text-error'"
              >
                {{ uploadResult.message }}
              </h2>
              <div
                v-if="uploadResult.results && uploadResult.results.errors.length > 0"
                class="mt-2 text-xs font-medium space-y-1"
                :class="uploadResult.success ? 'text-success' : 'text-error'"
              >
                <div
                  v-for="err in uploadResult.results.errors"
                  :key="err"
                  class="flex items-center gap-2"
                >
                  <div class="size-1 rounded-full bg-current" />
                  {{ err }}
                </div>
              </div>
              <div v-if="outcome" class="mt-3 text-xs font-medium text-success leading-relaxed">
                {{
                  outcome === 'processing'
                    ? t(
                        'upload_success_hint',
                        'Your files are being processed. Workouts will appear on your dashboard when the analysis is done.'
                      )
                    : t('upload_nothing_new_hint')
                }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { uploadOutcome } from '~/utils/upload-result'
  import { trackStartedRun } from '~/composables/useUserRuns'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('workout')

  definePageMeta({
    middleware: 'auth'
  })

  const fileInput = ref<HTMLInputElement | null>(null)
  const isDragging = ref(false)
  const selectedFiles = ref<File[]>([])
  const uploading = ref(false)
  /** Files of the running upload that have left: taking one off the list would not stop it. */
  const sentFiles = shallowRef<File[]>([])
  const batchResult = ref<{
    processed: number
    duplicates: number
    failed: number
    errors: string[]
    jobs: Map<string, { filename: string; restoring: boolean }>
  } | null>(null)
  const finished = reactive(new Map<string, 'added' | 'unchanged' | 'failed' | 'unknown'>())
  const uploadResult = computed(() => {
    const batch = batchResult.value
    if (!batch) return null
    const results = { ...batch, errors: [...batch.errors] }
    let pending = false
    let added = false
    for (const [id, file] of batch.jobs) {
      const status = finished.get(id)
      if (!status) pending = true
      else if (status === 'failed') {
        if (file.restoring) results.duplicates--
        else results.processed--
        results.failed++
        results.errors.push(`${file.filename}: ${t.value('upload_failed')}`)
      } else if (status !== 'unchanged') added = true
    }
    const { processed, duplicates, failed } = results
    return {
      success: processed + duplicates > 0,
      message: t.value('upload_result_summary', { processed, duplicates, failed }),
      results,
      outcome: !pending && added ? null : uploadOutcome({ processed, duplicates, queued: pending })
    }
  })
  const outcome = computed(() => uploadResult.value?.outcome)

  // Built in script rather than the template: the ICU plural default contains `}}`,
  // which Vue's template compiler would read as the end of the interpolation.
  const sessionCountLabel = computed(() =>
    t.value('upload_session_count', '{count, plural, one {# Session} other {# Sessions}}', {
      count: selectedFiles.value.length
    })
  )

  function handleDrop(e: DragEvent) {
    isDragging.value = false
    const files = e.dataTransfer?.files
    if (files?.length) {
      addFiles(Array.from(files))
    }
  }

  function handleFileSelect(e: Event) {
    const files = (e.target as HTMLInputElement).files
    if (files?.length) {
      addFiles(Array.from(files))
    }
  }

  function addFiles(files: File[]) {
    const validFiles = files.filter((file) => file.name.toLowerCase().endsWith('.fit'))

    if (validFiles.length < files.length) {
      useToast().add({
        title: t.value('upload_invalid_title', 'Invalid Files Skipped'),
        description: t.value('upload_invalid_description', 'Only .fit files are allowed.'),
        color: 'warning'
      })
    }

    // The same file picked twice. Devices reuse names, so the time of the file tells two apart;
    // the server compares the contents.
    const newFiles = validFiles.filter(
      (nf) =>
        !selectedFiles.value.some(
          (sf) => sf.name === nf.name && sf.size === nf.size && sf.lastModified === nf.lastModified
        )
    )

    selectedFiles.value = [...selectedFiles.value, ...newFiles]
    batchResult.value = null
  }

  function removeFile(index: number) {
    selectedFiles.value.splice(index, 1)
  }

  function clearQueue() {
    selectedFiles.value = []
    if (fileInput.value) {
      fileInput.value.value = ''
    }
  }

  function clearFiles() {
    clearQueue()
    batchResult.value = null
  }

  function formatFileSize(bytes: number) {
    if (bytes === 0) return '0 B'
    const k = 1024
    const sizes = ['B', 'KB', 'MB', 'GB']
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return formatNumber(bytes / Math.pow(k, i), 1, { trimZeros: true }) + ' ' + sizes[i]
  }

  const { refresh: refreshRuns } = useUserRuns()
  const { onTaskCompleted, onTaskFailed } = useUserRunsState({ checkOutput: true })
  onTaskFailed(
    'ingest-fit-file',
    (run) => {
      finished.set(run.id, 'failed')
    },
    { statuses: ['FAILED', 'CANCELED', 'TIMED_OUT'] }
  )

  // Listen for completion
  onTaskCompleted('ingest-fit-file', async (run) => {
    finished.set(
      run.id,
      run.resultUnknown ? 'unknown' : run.output?.unchanged ? 'unchanged' : 'added'
    )
    if (run.resultUnknown || run.output?.unchanged) return

    useToast().add({
      title: t.value('upload_complete_title', 'Processing Complete'),
      description: t.value(
        'upload_complete_description',
        'A workout file has been analyzed and added to your history.'
      ),
      color: 'success',
      icon: 'i-ph-check-circle-bold'
    })
  })

  // The server takes at most 100 files and 100 MB per request
  const MAX_BATCH_FILES = 100
  const MAX_BATCH_BYTES = 90 * 1024 * 1024
  const MAX_FILE_BYTES = 25 * 1024 * 1024

  function uploadBatches(files: File[]) {
    const batches: File[][] = []
    let current: File[] = []
    let bytes = 0
    for (const file of files) {
      // Refused by the server, so it goes alone and doesn't take others with it.
      if (file.size > MAX_FILE_BYTES) {
        batches.push([file])
        continue
      }
      if (current.length >= MAX_BATCH_FILES || bytes + file.size > MAX_BATCH_BYTES) {
        batches.push(current)
        current = []
        bytes = 0
      }
      current.push(file)
      bytes += file.size
    }
    if (current.length > 0) batches.push(current)
    return batches
  }

  async function uploadFiles() {
    if (selectedFiles.value.length === 0) return

    uploading.value = true
    // Files can be added while these are on their way
    const picked = [...selectedFiles.value]
    const results = { processed: 0, duplicates: 0, failed: 0, errors: [] as string[] }
    finished.clear()
    const jobs = new Map<string, { filename: string; restoring: boolean }>()
    // Files the server has taken: they leave the list, also when others failed
    const accepted = new Set<File>()

    try {
      for (const planned of uploadBatches(picked)) {
        const batch = planned.filter((file) => selectedFiles.value.includes(file))
        if (batch.length === 0) continue
        sentFiles.value = [...sentFiles.value, ...batch]
        const formData = new FormData()
        batch.forEach((file) => formData.append('file', file))
        try {
          const response = await ($fetch as any)('/api/workouts/upload-fit', {
            method: 'POST',
            body: formData
          })
          results.processed += response.results.processed
          results.duplicates += response.results.duplicates
          results.failed += response.results.failed
          results.errors.push(...response.results.errors)
          // One item for each file, in the order sent
          const items = response.results.items
          batch.forEach((file, index) => {
            const { state, jobId } = items?.[index] ?? {}
            if (jobId && !jobs.has(jobId)) {
              jobs.set(jobId, { filename: file.name, restoring: state === 'stored' })
              trackStartedRun(jobId, 'ingest-fit-file')
            }
            if (state === 'queued' || state === 'stored' || !response.results.failed) {
              accepted.add(file)
            }
          })
        } catch (error: any) {
          results.failed += batch.length
          results.errors.push(
            `${batch[0]!.name}${batch.length > 1 ? ` (+${batch.length - 1})` : ''}: ${
              serverError(error) || t.value('upload_failed', 'Upload failed')
            }`
          )
        }
      }

      batchResult.value = { ...results, jobs }
      refreshRuns()

      // The result stays until new files are picked; files that failed or came meanwhile stay in the list.
      if (accepted.size > 0) {
        const remaining = selectedFiles.value.filter((file) => !accepted.has(file))
        clearQueue()
        selectedFiles.value = remaining
      }
    } finally {
      uploading.value = false
      sentFiles.value = []
    }
  }

  useHead(
    computed(() => ({
      title: t.value('upload_nav_title', 'Upload Workouts'),
      meta: [
        {
          name: 'description',
          content: t.value(
            'upload_meta_description',
            'Manually upload FIT files to your training history.'
          )
        }
      ]
    }))
  )
</script>
