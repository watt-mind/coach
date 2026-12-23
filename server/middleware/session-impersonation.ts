import { defineEventHandler, getCookie } from 'h3'
import {
  clearImpersonationCookies,
  getImpersonatedUserId,
  IMPERSONATED_USER_COOKIE
} from '../utils/impersonation'

/**
 * Middleware that intercepts getServerSession calls and applies impersonation
 * This runs before all API routes and modifies the session in the event context
 */
export default defineEventHandler(async (event) => {
  // Skip for non-API routes
  if (!event.path.startsWith('/api')) {
    return
  }

  // Signing out also ends impersonation; the browser cannot delete the HttpOnly cookie itself.
  if (event.method === 'POST' && event.path.startsWith('/api/auth/signout')) {
    clearImpersonationCookies(event)
    return
  }

  // Skip for auth routes to avoid recursion
  if (event.path.startsWith('/api/auth')) {
    return
  }

  // Check for impersonation cookie
  if (!getCookie(event, IMPERSONATED_USER_COOKIE)) {
    return // No impersonation active
  }

  // Left over from another sign-in session: drop it together with the banner metadata.
  const impersonatedUserId = getImpersonatedUserId(event)
  if (!impersonatedUserId) {
    clearImpersonationCookies(event)
    return
  }

  // Store a flag that impersonation is active
  event.context.impersonation = {
    enabled: true,
    userId: impersonatedUserId
  }
})
