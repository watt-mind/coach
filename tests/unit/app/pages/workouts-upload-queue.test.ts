// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
})
