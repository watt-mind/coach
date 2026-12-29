// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { useUserRuns } from '../../../../app/composables/useUserRuns'
import Page from '../../../../app/pages/workouts/upload.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const translate = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) })
  }
})

describe('FIT upload', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps the files added while the others were uploading', async () => {
    let answer: (value: unknown) => void = () => {}
    vi.stubGlobal('$fetch', () => new Promise((resolve) => (answer = resolve)))
    const wrapper = await mountSuspended(Page, { shallow: true })
    const vm = wrapper.vm as any
    vi.useFakeTimers()

    vm.addFiles([new File(['a'], 'first.fit')])
    const upload = vm.uploadFiles()
    vm.addFiles([new File(['b'], 'second.fit')])
    answer({ results: { processed: 1, duplicates: 0, failed: 0, errors: [] } })
    await upload
    vi.advanceTimersByTime(2000)

    expect(vm.selectedFiles.map((file: File) => file.name)).toEqual(['second.fit'])
  })

  it('stops showing processing when the last queued file finishes', async () => {
    const items = ['ride', 'broken'].map((jobId) => ({ state: 'queued', jobId }))
    vi.stubGlobal('$fetch', async (url: string) =>
      url === '/api/workouts/upload-fit'
        ? { results: { processed: 2, duplicates: 0, failed: 0, errors: [], items } }
        : new Promise(() => {})
    )
    const wrapper = await mountSuspended(Page, { shallow: true })
    const vm = wrapper.vm as any
    vm.addFiles([new File(['a'], 'ride.fit'), new File(['b'], 'broken.fit')])
    await vm.uploadFiles()
    const { runs } = useUserRuns()
    const finish = (id: string, success: boolean) => ({
      id,
      taskIdentifier: 'ingest-fit-file',
      status: 'COMPLETED',
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      output: { success }
    })
    runs.value = [finish('ride', true)]
    await nextTick()
    expect(vm.outcome).toBe('processing')
    runs.value = [...runs.value, finish('broken', false)]
    await nextTick()
    expect(vm.outcome).toBeNull()
    expect(vm.uploadResult.results).toMatchObject({ processed: 1, failed: 1 })
    expect(vm.uploadResult.results.errors.join(' ')).toContain('broken.fit')
  })

  it('is processing while it looks for deleted sessions of a known file', async () => {
    const item = { state: 'stored', workoutId: 'w', jobId: 'redis:restore' }
    vi.stubGlobal('$fetch', async (url: string) =>
      url === '/api/workouts/upload-fit'
        ? { results: { processed: 0, duplicates: 1, failed: 0, errors: [], items: [item] } }
        : new Promise(() => {})
    )
    const wrapper = await mountSuspended(Page, { shallow: true })
    const vm = wrapper.vm as any
    vm.addFiles([new File(['a'], 'race.fit')])
    await vm.uploadFiles()
    expect(vm.outcome).toBe('processing')

    const { runs } = useUserRuns()
    const output = { success: true, unchanged: true }
    runs.value = [
      {
        id: item.jobId,
        taskIdentifier: 'ingest-fit-file',
        status: 'COMPLETED',
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        output
      }
    ]
    await nextTick()
    expect(vm.outcome).toBe('nothing_new')
  })

  it('does not send a file that was removed before its turn (CW-1428)', async () => {
    const requests: { names: string[]; answer: () => void }[] = []
    vi.stubGlobal('$fetch', (url: string, options: any) => {
      if (url !== '/api/workouts/upload-fit') return Promise.resolve([])
      const names = options.body.getAll('file').map((file: File) => file.name)
      const results = { processed: names.length, duplicates: 0, failed: 0, errors: [] }
      return new Promise((resolve) => requests.push({ names, answer: () => resolve({ results }) }))
    })
    const wrapper = await mountSuspended(Page, { shallow: true })
    const vm = wrapper.vm as any
    vm.addFiles(Array.from({ length: 102 }, (_, i) => new File(['a'], `${i}.fit`)))

    const upload = vm.uploadFiles()
    expect(requests[0]!.names).toHaveLength(100)
    expect(vm.sentFiles).toHaveLength(100)
    vm.removeFile(100)
    requests[0]!.answer()
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    requests[1]!.answer()
    await upload

    expect(requests[1]!.names).toEqual(['101.fit'])
    expect(vm.uploadResult.results.processed).toBe(101)
    expect(vm.selectedFiles).toEqual([])
    expect(vm.sentFiles).toEqual([])
  })

  it('keeps only the files that failed (CW-1525)', async () => {
    vi.stubGlobal('$fetch', async (url: string) =>
      url === '/api/workouts/upload-fit'
        ? {
            results: {
              processed: 1,
              duplicates: 0,
              failed: 1,
              errors: ['run.fit: broken'],
              items: [{ state: 'queued' }, { state: 'failed' }]
            }
          }
        : []
    )
    const wrapper = await mountSuspended(Page, { shallow: true })
    const vm = wrapper.vm as any
    vm.addFiles([new File(['a'], 'ride.fit'), new File(['b'], 'run.fit')])
    await vm.uploadFiles()

    expect(vm.selectedFiles.map((file: File) => file.name)).toEqual(['run.fit'])
  })
})
