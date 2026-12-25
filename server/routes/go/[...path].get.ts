import { webPathForMobileLink } from '../../utils/mobile-app-links'

export default defineEventHandler((event) =>
  sendRedirect(
    event,
    webPathForMobileLink(getRouterParam(event, 'path', { decode: true }) || ''),
    302
  )
)
