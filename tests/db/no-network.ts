/**
 * Database tests must not reach a real service. A call that a test forgot to mock is refused, as
 * wrong credentials are: a thrown network error would make the clients retry past the test's limit.
 */
const realFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (['localhost', '127.0.0.1'].includes(url.hostname)) return realFetch(input, init)
  return new Response(`Blocked a request to ${url.hostname} in a database test`, { status: 403 })
}
