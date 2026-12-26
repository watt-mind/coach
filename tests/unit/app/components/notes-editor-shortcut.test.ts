// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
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

async function openEditor(modelValue = 'Heavy legs') {
  const wrapper = await mountSuspended(NotesEditor, {
    props: { modelValue, apiEndpoint: '/api/workouts/w1/notes' },
    attachTo: document.body
  })
  await wrapper
    .findAll('button')
    .find((button) => button.text() === 'notes_edit')!
    .trigger('click')
  await flushPromises()
  return wrapper
}

const press = (element: Element, init: KeyboardEventInit) =>
  element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...init }))

describe('notes editor save shortcut (CW-1141)', () => {
  beforeEach(() => {
    patch.mockReset().mockResolvedValue({ success: true })
    vi.stubGlobal('$fetch', patch)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps line breaks through an edit', async () => {
    const wrapper = await openEditor('Heavy legs\nslow start\n\nBetter later')
    press(wrapper.find('.ProseMirror').element, { ctrlKey: true })
    await flushPromises()

    expect(patch.mock.calls[0]![1].body).toEqual({
      notes: 'Heavy legs\nslow start\n\nBetter later'
    })
    wrapper.unmount()
  })

  it.each([{ metaKey: true }, { ctrlKey: true }])(
    'saves once on %o+Enter without adding a line break',
    async (modifier) => {
      const wrapper = await openEditor()
      const editor = wrapper.find('.ProseMirror').element

      press(editor, modifier)
      press(editor, modifier)
      await flushPromises()

      expect(patch).toHaveBeenCalledTimes(1)
      expect(patch.mock.calls[0]![1].body).toEqual({ notes: 'Heavy legs' })
      wrapper.unmount()
    }
  )
})
