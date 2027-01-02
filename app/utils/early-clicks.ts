/**
 * The server's page is visible before the app runs, and a click in between would do nothing. The
 * script in the page remembers the last one, and the plugin carries it out once the app listens.
 */
type EarlyClick = { event: Event; target: HTMLElement; label: string; at: number }
declare global {
  interface Window {
    __earlyClick?: { last?: EarlyClick; stop: () => void }
  }
}

/** A later answer to a click would surprise more than it helps. */
const MAX_AGE_MS = 5000

/** Links and forms work without the app, so only buttons that need it are remembered. */
export const EARLY_CLICK_SCRIPT = `(function(){function f(e){var b=e.target.closest&&e.target.closest('button,[role=button],[role=tab]');s.last=b&&!b.closest('a')&&!(b.form&&b.type==='submit')?{event:e,target:b,label:(b.getAttribute('aria-label')||'')+b.textContent,at:Date.now()}:undefined}var s=window.__earlyClick={stop:function(){document.removeEventListener('click',f,true)}};document.addEventListener('click',f,true)})()`

/**
 * Parts of the page already listen while others still load. Vue stamps every event that one of its
 * handlers received; such a click is done, and repeating it could delete, pay or send twice.
 */
const isHandled = (event: Event) => '_vts' in event || event.defaultPrevented

const labelOf = (button: HTMLElement) =>
  (button.getAttribute('aria-label') || '') + button.textContent

export function replayEarlyClick() {
  const early = window.__earlyClick
  if (!early) return
  early.stop()
  delete window.__earlyClick
  const click = early.last
  if (!click || isHandled(click.event)) return
  if (!click.target.isConnected || Date.now() - click.at > MAX_AGE_MS) return
  // The button may stand for something else by now
  if (labelOf(click.target) === click.label) click.target.click()
}
