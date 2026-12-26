// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import NotesEditor from '../../../../app/components/NotesEditor.vue'

const patch = vi.fn()

vi.mock('@tolgee/vue', async () => {
  const { ref } = await import('vue')
  return {
    useTranslate: () => ({ t: ref((key: string) => key) }),
    useTolgee: () => ref({ getLanguage: () => 'en' })
  }
})

const mount = async (apiEndpoint: string) => {
  const wrapper = await mountSuspended(NotesEditor, {
    props: { modelValue: 'Heavy legs', apiEndpoint }
  })
  await flushPromises()
  return wrapper
}

const click = async (wrapper: any, label: string) => {
  await wrapper
    .findAll('button')
    .find((button: any) => button.text() === label)!
    .trigger('click')
  await flushPromises()
}

const type = (wrapper: any, text: string) => wrapper.vm.editor.commands.setContent(`<p>${text}</p>`)

enableAutoUnmount(afterEach)

describe('unsaved notes', () => {
  beforeEach(() => {
    patch.mockReset().mockResolvedValue({ success: true })
    vi.stubGlobal('$fetch', patch)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('come back when the page builds the editor again', async () => {
    const first = await mount('/notes/a')
    await click(first, 'notes_edit')
    type(first, 'Better later')
    first.unmount()

    const other = await mount('/notes/b')
    expect(other.find('.ProseMirror').exists()).toBe(false)

    const second = await mount('/notes/a')
    expect(second.find('.ProseMirror').text()).toBe('Better later')
    await click(second, 'notes_save')
    expect(patch.mock.calls[0]![1].body).toEqual({ notes: 'Better later' })
    second.unmount()

    expect((await mount('/notes/a')).find('.ProseMirror').exists()).toBe(false)
  })

  it('keep a blank line that was typed as two line breaks', async () => {
    const wrapper = await mount('/notes/breaks')
    await click(wrapper, 'notes_edit')
    ;(wrapper.vm as any).editor.commands.setContent('<p>a<br><br>b<br>c</p>')
    await click(wrapper, 'notes_save')
    expect(patch.mock.calls[0]![1].body).toEqual({ notes: 'a\n\nb\nc' })
  })

  it('are not kept after a cancel or without a change', async () => {
    const cancelled = await mount('/notes/c')
    await click(cancelled, 'notes_edit')
    type(cancelled, 'Better later')
    await click(cancelled, 'notes_cancel')
    await click(cancelled, 'notes_edit')
    cancelled.unmount()

    expect((await mount('/notes/c')).find('.ProseMirror').exists()).toBe(false)
  })

  it('stay open when they were typed during a save', async () => {
    let answer!: (value: unknown) => void
    patch.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const wrapper = await mount('/notes/d')
    await click(wrapper, 'notes_edit')
    await click(wrapper, 'notes_save')
    type(wrapper, 'Heavy legs, better later')
    answer({ success: true })
    await flushPromises()

    expect(wrapper.find('.ProseMirror').text()).toBe('Heavy legs, better later')
    await click(wrapper, 'notes_save')
    expect(patch.mock.calls[1]![1].body).toEqual({ notes: 'Heavy legs, better later' })
    expect(wrapper.find('.ProseMirror').exists()).toBe(false)
  })
})
