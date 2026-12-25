import { fixAriaExpandedRolesInRoot } from '~/utils/aria-fix'

export default defineNuxtPlugin(() => {
  if (!import.meta.client) return

  onNuxtReady(() => {
    fixAriaExpandedRolesInRoot(document)

    const pendingRoots = new Set<HTMLElement>()
    let frameId: number | null = null

    const flush = () => {
      frameId = null
      for (const root of pendingRoots) {
        if (root.isConnected) {
          fixAriaExpandedRolesInRoot(root)
        }
      }
      pendingRoots.clear()
    }

    const scheduleFlush = () => {
      if (frameId !== null) return
      frameId = window.requestAnimationFrame(flush)
    }

    // Observe dynamic DOM updates (e.g. navigation renders, modals, accordions)
    // and only scan the mutated subtrees once per animation frame.
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === 'childList') {
          for (const node of mutation.addedNodes) {
            if (node instanceof HTMLElement) {
              pendingRoots.add(node)
            }
          }
        } else if (
          mutation.type === 'attributes' &&
          mutation.attributeName === 'aria-expanded' &&
          mutation.target instanceof HTMLElement
        ) {
          pendingRoots.add(mutation.target)
        }
      }

      if (pendingRoots.size > 0) {
        scheduleFlush()
      }
    })

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-expanded']
    })
  })
})
