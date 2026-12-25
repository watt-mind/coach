let region: HTMLElement | null = null

// One region for the whole app: a live region that is re-created with the moved item says nothing.
export function announce(message: string) {
  if (typeof document === 'undefined') return
  if (!region?.isConnected) {
    region = document.createElement('div')
    region.className = 'sr-only'
    region.setAttribute('role', 'status')
    region.setAttribute('aria-live', 'polite')
    document.body.appendChild(region)
  }
  const target = region
  // Emptied first, so the same message is read again.
  target.textContent = ''
  setTimeout(() => {
    target.textContent = message
  }, 100)
}
