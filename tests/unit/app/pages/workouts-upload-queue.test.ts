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
})
