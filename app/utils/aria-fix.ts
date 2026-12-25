const ARIA_EXPANDED_SELECTOR = 'span[aria-expanded]:not([role]), div[aria-expanded]:not([role])'

function fixSingleElement(el: HTMLElement) {
  if (!el.hasAttribute('role')) {
    el.setAttribute('role', 'button')
  }
  if (
    el.getAttribute('role') === 'button' &&
    !el.getAttribute('aria-label') &&
    !el.textContent?.trim()
  ) {
    const labelText =
      el
        .closest('li, a, button, nav')
        ?.querySelector('span:not([aria-expanded])')
        ?.textContent?.trim() ||
      el.parentElement?.textContent?.trim() ||
      'Toggle section'
    el.setAttribute('aria-label', labelText)
  }
}

export function fixAriaExpandedRolesInRoot(root: Document | HTMLElement) {
  if (root instanceof HTMLElement && root.matches(ARIA_EXPANDED_SELECTOR)) {
    fixSingleElement(root)
  }

  const triggers = root.querySelectorAll<HTMLElement>(ARIA_EXPANDED_SELECTOR)
  triggers.forEach(fixSingleElement)
}
