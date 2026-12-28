// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import {
  cloneVNode,
  createApp,
  createTextVNode,
  Fragment,
  h,
  nextTick,
  ref,
  type App,
  type VNode
} from 'vue'
import { keepTranslatedPagesWorking } from '../../../app/utils/translated-page'

let restore: (() => void) | undefined
let app: App | undefined

afterEach(() => {
  restore?.()
  app?.unmount()
  restore = app = undefined
  document.body.innerHTML = ''
})

function mountPage(render: (state: { open: boolean; show: boolean }) => VNode) {
  const state = ref({ open: false, show: true })
  const errors: unknown[] = []
  const root = document.body.appendChild(document.createElement('div'))
  app = createApp({ render: () => render(state.value) })
  app.config.errorHandler = (error) => errors.push(error)
  app.mount(root)
  return { state, errors, page: root.firstElementChild as HTMLElement }
}

const simplePage = ({ open }: { open: boolean }) =>
  h('p', [h('u', 'first'), 'Hi', open ? h('b', 'New') : null, 'Hello', h('i', 'end')])

type Translator = (text: Node, font: HTMLElement) => void
const replace: Translator = (text, font) => text.parentNode!.replaceChild(font, text)
const insertThenRemove: Translator = (text, font) => {
  text.parentNode!.insertBefore(font, text)
  text.parentNode!.removeChild(text)
}
const removeThenInsert: Translator = (text, font) => {
  const { parentNode, nextSibling } = text
  parentNode!.removeChild(text)
  parentNode!.insertBefore(font, nextSibling)
}
const wrap: Translator = (text, font) => {
  replace(text, font)
  font.replaceChildren(text)
}

/** Every text of the page moves out and a <font> with the translation takes its place. */
function translate(page: HTMLElement, translator: Translator) {
  for (const text of [...page.childNodes]) {
    if (text.nodeType !== 3 || !text.textContent) continue
    const font = document.createElement('font')
    font.textContent = `${text.textContent} (sr)`
    translator(text, font)
  }
}

const text = (key: string, value: string) => cloneVNode(createTextVNode(value), { key })
const tags = (page: HTMLElement) => Array.from(page.children, (child) => child.tagName)

describe('a page translated by the browser', () => {
  it('breaks without the guard', async () => {
    const { state, errors, page } = mountPage(simplePage)
    translate(page, replace)
    state.value.open = true
    await nextTick()
    expect(errors).toHaveLength(1)
    expect(tags(page)).not.toContain('B')
  })

  it.each([
    ['replaced', replace],
    ['replaced in two steps', insertThenRemove],
    ['removed first', removeThenInsert],
    ['wrapped', wrap]
  ])('puts a new element in its place when the texts are %s', async (_, translator) => {
    restore = keepTranslatedPagesWorking()
    const { state, errors, page } = mountPage(simplePage)
    translate(page, translator)
    state.value.open = true
    await nextTick()
    expect(errors).toEqual([])
    expect(tags(page)).toEqual(['U', 'FONT', 'B', 'FONT', 'I'])
    state.value.open = false
    await nextTick()
    expect(tags(page)).toEqual(['U', 'FONT', 'FONT', 'I'])
  })

  it('leaves nothing behind when the block around the new element goes', async () => {
    restore = keepTranslatedPagesWorking()
    const { state, errors, page } = mountPage(({ open, show }) =>
      h('section', [
        show ? h(Fragment, { key: 'block' }, [open ? h('b', 'New') : null, 'Hello']) : null,
        h('i', 'end')
      ])
    )
    translate(page, replace)
    state.value.open = true
    await nextTick()
    expect(tags(page)).toEqual(['B', 'FONT', 'I'])
    state.value.show = false
    await nextTick()
    expect(tags(page)).toEqual(['I'])
    state.value.show = true
    await nextTick()
    expect(tags(page)).toEqual(['B', 'I'])
    expect(errors).toEqual([])
  })

  it.each([
    ['replaced', replace],
    ['replaced in two steps', insertThenRemove],
    ['removed first', removeThenInsert]
  ])('tells two texts side by side apart when they are %s', async (_, translator) => {
    restore = keepTranslatedPagesWorking()
    const { state, page } = mountPage(({ open }) =>
      h('p', [
        text('a', 'Hi'),
        ...(open ? [h('b', { key: 'new' }, 'New')] : []),
        text('b', 'Hello')
      ])
    )
    translate(page, translator)
    state.value.open = true
    await nextTick()
    expect(tags(page)).toEqual(['FONT', 'B', 'FONT'])
  })

  it('still refuses to insert before an element that is somewhere else', () => {
    restore = keepTranslatedPagesWorking()
    const parent = document.body.appendChild(document.createElement('div'))
    parent.innerHTML = '<font>Zdravo</font>'
    const child = document.createElement('b')
    expect(() => parent.insertBefore(child, document.createElement('i'))).toThrow()
    expect(() => parent.insertBefore(child, document.createTextNode('Hi'))).toThrow()
  })
})
