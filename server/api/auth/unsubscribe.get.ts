/**
 * Mail apps without one-click unsubscribing open the address of the header in a browser. The page
 * does the rest: link scanners open addresses too, so this must not unsubscribe by itself.
 */
export default defineEventHandler((event) => {
  const token = String(getQuery(event).token ?? '')
  return sendRedirect(event, `/unsubscribe?token=${encodeURIComponent(token)}`)
})
