// Only a tool knows whether it refused before writing. Keep that signal off the wire.
const refusals = new WeakSet<object>()
export function refuseWrite<T extends object>(result: T): T {
  refusals.add(result)
  return result
}
export function isWriteRefusal(result: unknown) {
  return typeof result === 'object' && result !== null && refusals.has(result)
}
