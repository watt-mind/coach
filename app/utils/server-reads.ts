type Read = (url: string, options?: Record<string, unknown>) => Promise<any>

/** The server sends the page after this time at the latest. What is missing loads in the browser. */
const BUDGET_MS = 1000
/** One page must not take all connections to the database. */
const AT_ONCE = 4

/**
 * The reads of one page while the server draws it. All of them together get `budgetMs`: Nitro calls
 * its own API without a network, where neither `timeout` nor an abort signal has any effect.
 */
export function createServerReads(request: Read, { budgetMs = BUDGET_MS, atOnce = AT_ONCE } = {}) {
  const waiting: Array<() => void> = []
  let running = 0
  let deadline = 0
  /** Reads without an answer, also those whose caller goes on without it. */
  let failures = 0

  function next() {
    while (running < atOnce && waiting.length) waiting.shift()!()
  }

  const read: Read = (url, options) =>
    new Promise((resolve, reject) => {
      deadline ||= Date.now() + budgetMs
      const late = () => new Error(`No answer in time from ${url}`)
      if (Date.now() >= deadline) {
        failures++
        return reject(late())
      }
      let isLate = false
      const timer = setTimeout(() => {
        isLate = true
        failures++
        reject(late())
      }, deadline - Date.now())
      waiting.push(() => {
        if (isLate) return
        running++
        request(url, { retry: 0, ...options })
          .then(resolve, (error) => {
            const status = error?.statusCode ?? error?.status
            if (!isLate && !(status >= 400 && status < 500)) failures++
            reject(error)
          })
          .finally(() => {
            clearTimeout(timer)
            // A late one keeps its place until it ends, so that slow reads don't pile up
            running--
            next()
          })
      })
      next()
    })

  return {
    read,
    /** The page has its whole time from here on, whatever its frame took. */
    restart() {
      deadline = 0
    },
    /** Runs `load` and tells whether every read in the meantime had an answer. */
    async isComplete(load: () => Promise<unknown>) {
      const before = failures
      await load()
      return failures === before
    }
  }
}
