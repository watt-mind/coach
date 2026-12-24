import { isLocalizedPublicPath, splitLocalePath } from '#shared/public-locale'

/** `/pricing/` and `/DE/pricing` lead to the one address that search engines should know. */
export default defineEventHandler((event) => {
  if (event.method !== 'GET' && event.method !== 'HEAD') return

  const { pathname, search } = getRequestURL(event)
  const address = pathname.toLowerCase().replace(/\/+$/, '') || '/'
  if (address === pathname || !isLocalizedPublicPath(splitLocalePath(address).path)) return

  return sendRedirect(event, address + search, 301)
})
