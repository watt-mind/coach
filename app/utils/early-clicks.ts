/**
 * The server's page is visible before the app runs, and a click in between would do nothing. The
 * script in the page remembers the last one, and the plugin carries it out once the app listens.
 */
type EarlyClick = { target: HTMLElement; at: number }
declare global {
  interface Window {
    __earlyClick?: { last?: EarlyClick; stop: () => void }
  }
}

/** A later answer to a click would surprise more than it helps. */
const MAX_AGE_MS = 5000

/** Links and forms work without the app, so only buttons that need it are remembered. */
export const EARLY_CLICK_SCRIPT = `(function(){function f(e){var b=e.target.closest&&e.target.closest('button,[role=button],[role=tab]');s.last=b&&!b.closest('a')&&!(b.form&&b.type==='submit')?{target:b,at:Date.now()}:undefined}var s=window.__earlyClick={stop:function(){document.removeEventListener('click',f,true)}};document.addEventListener('click',f,true)})()`

export function replayEarlyClick() {
  const early = window.__earlyClick
  if (!early) return
  early.stop()
  delete window.__earlyClick
  const click = early.last
  if (click && click.target.isConnected && Date.now() - click.at < MAX_AGE_MS) click.target.click()
}
