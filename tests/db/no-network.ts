/** Database tests must not reach a real service: a call that a test forgot to mock fails here. */
const realFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (['localhost', '127.0.0.1'].includes(url.hostname)) return realFetch(input, init)
  throw new TypeError(`Blocked a request to ${url.hostname} in a database test`)
}
