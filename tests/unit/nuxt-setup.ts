// The setup file of @nuxt/test-utils does nothing outside a browser environment, but
// loading it (Vue, Nuxt) cost every Node test file about 150ms.
if (typeof document !== 'undefined') {
  // @ts-expect-error -- an alias that only exists in vitest.config.ts
  await import('#nuxt-test-setup')
}
