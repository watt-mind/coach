/**
 * Read scopes a connected app (OAuth token) needs to receive a live WebSocket event: the scopes of
 * the REST endpoint that returns the same data. `null` = no scope is enough, because REST does not
 * serve that data to connected apps either. The table is documented in docs/developer/scopes.md.
 */
export function requiredScopesForWsEvent(data: any): string[] | null {
  const type = typeof data?.type === 'string' ? data.type : ''
  // GET /api/chat/memory takes no OAuth tokens.
  if (type === 'chat_memory_event') return null
  // GET /api/chat/messages, /api/chat/rooms
  if (type.startsWith('chat_')) return ['chat:read']

  switch (type) {
    // GET /api/notifications
    case 'notification_new':
    case 'notification_read':
      return ['profile:read']
    case 'domain_event':
      return requiredScopesForDomainEvent(data.event?.entityType)
    // Tell the socket itself that it is being closed.
    case 'account_deactivated':
    case 'access_reset':
    case 'app_access_revoked':
    case 'coaching_access_revoked':
      return []
    // GET /api/runs/** takes no OAuth tokens: output, error and tags can hold data of any area.
    case 'run_update':
    default:
      return null
  }
}

function requiredScopesForDomainEvent(entityType: unknown): string[] | null {
  switch (entityType) {
    // GET /api/workouts/:id, /api/planned-workouts/:id
    case 'workout':
    case 'planned_workout':
      return ['workout:read']
    // GET /api/calendar, which also returns notes, takes no OAuth tokens.
    case 'calendar_note':
    case 'bulk':
    default:
      return null
  }
}
