/** Keep active page preloads intact. These modules load on language selection, consent or sharing. */
export function configurePrefetch(manifest: Record<string, { src?: string; prefetch?: boolean }>) {
  for (const [key, file] of Object.entries(manifest)) {
    const source = file.src ?? key
    if (
      /(^|\/)locale-messages\//.test(source) ||
      /(^|\/)utils\/sentry-replay\.ts$/.test(source) ||
      /(^|\/)components\/dashboard\/ShareCoachWattsModal\.vue$/.test(source)
    ) {
      file.prefetch = false
    }
  }
}
