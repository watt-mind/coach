export default defineEventHandler((event) => {
  // Apps of other developers call these routes from their own pages, so every origin is allowed.
  // They sign in with a bearer token. Never add Access-Control-Allow-Credentials here: without
  // it, browsers do not let another site read an answer that was made with the user's cookies.
  if (event.path.startsWith('/api/oauth') || event.path.startsWith('/api/workouts')) {
    setResponseHeaders(event, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS, PUT, DELETE',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With'
    })

    if (getMethod(event) === 'OPTIONS') {
      return 'OK'
    }
  }
})
