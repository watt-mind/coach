import type { AsyncData, AsyncDataOptions } from '#app'
import type { MaybeRefOrGetter } from 'vue'
import { createServerReads } from '~/utils/server-reads'

/**
 * How long opening a page waits for its data. Most answers are there by then, so the page appears
 * once, complete. After that the page opens with its skeleton.
 */
export const PAGE_GRACE_MS = 250

/** For `await` in a page's setup: goes on when the work is done, at the latest after the grace time. */
export function withinGrace(work: Promise<unknown>, graceMs = PAGE_GRACE_MS) {
  return Promise.race([work.then(() => {}), wait(graceMs)])
}

const STATE_PREFIX = 'page:'

/** The server's reads for the page it is drawing, which share one time limit. */
export function useServerReads(): ReturnType<typeof createServerReads> {
  const nuxtApp = useNuxtApp() as any
  if (!nuxtApp._serverReads) {
    nuxtApp._serverReads = createServerReads(useRequestFetch() as any)
    // Also where a page works without the `auth` middleware, which sends the same
    useResponseHeader('Cache-Control').value = 'private, no-store'
  }
  return nuxtApp._serverReads
}

/** `$fetch` for reading page data: on the server with the visitor's session and a time limit. */
export function usePageFetch(): (url: string, options?: Record<string, unknown>) => Promise<any> {
  if (import.meta.client) return (url, options) => ($fetch as any)(url, options)
  return useServerReads().read
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * State of a page that outlives the page: the server sends it along with the HTML, and whoever
 * comes back sees it at once while it is loaded again. Empty after a sign-out.
 */
export function usePageState<T>(key: string, init: () => T) {
  return useState<T>(STATE_PREFIX + key, init)
}

/** For `resetClientState`: nothing of one account may show up for the next. */
export function clearPageState() {
  clearNuxtState((key) => key.startsWith(STATE_PREFIX), { reset: true })
  remembered.clear()
  startedLoads().clear()
}

/**
 * Loads what a page or card shows, into `usePageState`. On the server while it renders. In the
 * browser right away, and `await` holds the page back until the data is there, for a moment at most.
 *
 * `load` has to read with `usePageFetch()` and must not show an error on the server: a load that
 * throws or returns `false` there runs again in the browser.
 */
export function usePageLoad(key: string, load: () => Promise<unknown>) {
  const loaded = usePageState(`${key}:loaded`, () => false)
  const nuxtApp = useNuxtApp()
  const reads = import.meta.server ? useServerReads() : undefined

  async function run() {
    try {
      let result: unknown
      // A part that the page can do without is loaded again too, when it had no answer
      const isComplete = reads
        ? await reads.isComplete(async () => (result = await load()))
        : ((result = await load()), true)
      if (result !== false && isComplete) loaded.value = true
    } catch (error) {
      console.error(`Failed to load ${key}:`, error)
    }
  }

  // A page can start the loads of its cards, which then find them running or just done.
  const started = startedLoads()
  function start() {
    const recent = started.get(key)
    if (recent && Date.now() - recent.at < SHARED_MS) return recent.work
    const work = run()
    started.set(key, { at: Date.now(), work })
    return work
  }

  let ready: Promise<void> = Promise.resolve()
  if (import.meta.server) {
    ready = start()
    onServerPrefetch(() => ready)
  } else if (nuxtApp.isHydrating) {
    // The first drawing has to match the server's, so nothing changes before it is done.
    if (!loaded.value) onMounted(start)
  } else {
    const work = start()
    if (!loaded.value) ready = withinGrace(work)
  }

  return Object.assign(ready, { loaded, reload: run })
}

const SHARED_MS = 2000

/** Loads that are running or just done, by key. Of one visitor: on the server per request. */
function startedLoads(): Map<string, { at: number; work: Promise<void> }> {
  const nuxtApp = useNuxtApp() as any
  return (nuxtApp._startedPageLoads ??= new Map())
}

/** Last answers of `usePageData`, for coming back to a page. In the browser only. */
const remembered = new Map<string, unknown>()

/**
 * `useAsyncData` for a page in the signed-in area: the last answer shows at once on return and is
 * loaded again behind it. `pending` is only true while there is nothing to show. What failed on the
 * server is still pending: the browser loads it again.
 */
export function usePageData<T>(
  key: MaybeRefOrGetter<string>,
  handler: () => Promise<T>,
  options: Omit<AsyncDataOptions<T>, 'getCachedData' | 'lazy'> = {}
) {
  const nuxtApp = useNuxtApp()
  const keyOf = () => toValue(key)
  const isReturn = import.meta.client && !nuxtApp.isHydrating && remembered.has(keyOf())

  const result = useAsyncData<T>(typeof key === 'string' ? key : computed(keyOf), handler, {
    ...options,
    getCachedData: (name: string, app: any, context: { cause: string }) =>
      app.isHydrating
        ? app.payload.data[name]
        : import.meta.client && context.cause === 'initial'
          ? remembered.get(name)
          : undefined
  } as any) as unknown as AsyncData<T, any>

  if (import.meta.client) {
    watch(
      [keyOf, result.data, result.status],
      ([name, data, status]) => {
        if (status === 'success' && data != null) remembered.set(name, data)
      },
      { immediate: true }
    )
    if (isReturn) onMounted(() => void result.refresh())
  }

  const isServersTurn = ref(import.meta.server || Boolean(nuxtApp.isHydrating))
  if (import.meta.client && nuxtApp.isHydrating) {
    onMounted(async () => {
      if (result.error.value && result.data.value == null) await result.refresh()
      isServersTurn.value = false
    })
  }
  const error = computed(() => (isServersTurn.value ? undefined : result.error.value))
  const status = computed(() =>
    isServersTurn.value && result.status.value === 'error' ? 'pending' : result.status.value
  )

  const last = shallowRef<{ key: string; data: T }>()
  watch(
    result.data,
    (data) => {
      if (data != null) last.value = { key: keyOf(), data: data as T }
    },
    { immediate: true, flush: 'sync' }
  )
  // A failed refresh empties `useAsyncData`; what is on the screen stays.
  const data = computed({
    get: () => result.data.value ?? (last.value?.key === keyOf() ? last.value?.data : undefined),
    set: (value) => {
      result.data.value = value as any
    }
  })
  const pending = computed(() => data.value == null && ['pending', 'idle'].includes(status.value))

  const ready =
    import.meta.client && !nuxtApp.isHydrating ? withinGrace(result) : result.then(() => {})
  const answer = {
    data,
    pending,
    refreshing: computed(() => result.status.value === 'pending'),
    status,
    error,
    refresh: result.refresh
  }
  return Object.assign(
    ready.then(() => answer),
    answer
  )
}

/**
 * Whether the content of `usePageLoad(key)` is still on its way: true from the start until it was
 * loaded once. A later load happens behind what is on the screen. Set it as you would a `ref`.
 */
export function usePageLoading(key: string) {
  const loaded = usePageState(`${key}:loaded`, () => false)
  const running = ref(true)
  return computed({
    // What could not be loaded on the server is loaded in the browser, so it is not missing yet.
    get: () => (import.meta.server || running.value) && !loaded.value,
    set: (value: boolean) => {
      running.value = value
    }
  })
}

/**
 * `Promise.all` for the parts of a page: waits for every part, also after one failed, so that
 * nothing changes any more once the server has drawn the page.
 */
export async function loadAll(parts: Array<Promise<unknown>>) {
  const failure = (await Promise.allSettled(parts)).find(({ status }) => status === 'rejected')
  if (failure) throw (failure as PromiseRejectedResult).reason
}

/**
 * For a page whose content is too large to send along with the HTML or to keep: loads it in the
 * browser. `await` holds the page back until it is there, for a moment at most.
 */
export function useBrowserLoad(load: () => Promise<unknown>) {
  if (import.meta.server) return Promise.resolve()
  if (useNuxtApp().isHydrating) {
    onMounted(load)
    return Promise.resolve()
  }
  return withinGrace(load())
}
