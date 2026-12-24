import type { ObjectDirective } from 'vue'

type PressElement = HTMLElement & { _pressKeydown?: (event: KeyboardEvent) => void }

function apply(el: HTMLElement, enabled: boolean) {
  if (enabled) {
    el.setAttribute('role', 'button')
    el.setAttribute('tabindex', '0')
  } else {
    el.removeAttribute('role')
    el.removeAttribute('tabindex')
  }
}

/**
 * `v-press` next to `@click` on a box that can't be a <button>, for example because it holds
 * headings or lists: it can be reached with Tab, works with Enter and Space, and a screen reader
 * calls it a button. `v-press="false"` turns it off. Not for boxes that hold other buttons or
 * links; see docs/04-guides/frontend-patterns.md, "Accessibility".
 */
export const press: ObjectDirective<PressElement, boolean | undefined> = {
  mounted(el, { value }) {
    apply(el, value !== false)
    el._pressKeydown = (event) => {
      if (event.target !== el || (event.key !== 'Enter' && event.key !== ' ')) return
      if (el.getAttribute('role') !== 'button') return
      event.preventDefault()
      if (!event.repeat) el.click()
    }
    el.addEventListener('keydown', el._pressKeydown)
  },
  updated(el, { value, oldValue }) {
    if (value !== oldValue) apply(el, value !== false)
  },
  beforeUnmount(el) {
    if (el._pressKeydown) el.removeEventListener('keydown', el._pressKeydown)
  },
  getSSRProps: ({ value }) => (value === false ? {} : { role: 'button', tabindex: '0' })
}

export default defineNuxtPlugin((nuxtApp) => {
  nuxtApp.vueApp.directive('press', press)
})

declare module 'vue' {
  interface GlobalDirectives {
    vPress: typeof press
  }
}
