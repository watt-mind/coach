function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const BYTES_PER_CHUNK = 16 * 1024
const OUTPUT_CHUNK_LENGTH = 64 * 1024

/** The `Buffer.toJSON()` shape, written without first copying the bytes into an array. */
function* serializeBytesJson(value: Uint8Array): Generator<string> {
  yield '{"type":"Buffer","data":['

  for (let start = 0; start < value.length; start += BYTES_PER_CHUNK) {
    const part = value.subarray(start, start + BYTES_PER_CHUNK).join(',')
    yield start > 0 ? `,${part}` : part
  }

  yield ']}'
}

export function* serializeJsonChunks(value: unknown, inArray = false): Generator<string> {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    if (inArray) {
      yield 'null'
    }

    return
  }

  if (value === null || typeof value !== 'object') {
    yield JSON.stringify(value)
    return
  }

  if (value instanceof Uint8Array) {
    yield* serializeBytesJson(value)
    return
  }

  if (Array.isArray(value)) {
    yield '['

    for (const [index, item] of value.entries()) {
      if (index > 0) {
        yield ','
      }

      yield* serializeJsonChunks(item, true)
    }

    yield ']'
    return
  }

  if (value instanceof Date) {
    yield JSON.stringify(value)
    return
  }

  if (!isPlainObject(value) && typeof (value as { toJSON?: () => unknown }).toJSON === 'function') {
    yield* serializeJsonChunks((value as { toJSON: () => unknown }).toJSON(), inArray)
    return
  }

  yield '{'

  let isFirstProperty = true

  for (const key of Object.keys(value)) {
    const propertyValue = (value as Record<string, unknown>)[key]

    if (propertyValue === undefined || typeof propertyValue === 'function') {
      continue
    }

    if (!isFirstProperty) {
      yield ','
    }

    isFirstProperty = false
    yield JSON.stringify(key)
    yield ':'
    yield* serializeJsonChunks(propertyValue)
  }

  yield '}'
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown[]> {
  return typeof value === 'object' && value !== null && Symbol.asyncIterator in value
}

/**
 * Like serializeJsonChunks, but an async iterable of batches, at the top, as a property of a
 * plain object or of a row in such a batch, is written as one array while only one batch of it is
 * held in memory.
 */
async function* serializeBatchedChunks(value: unknown, inArray = false): AsyncGenerator<string> {
  if (isAsyncIterable(value)) {
    yield '['
    let separator = ''
    for await (const batch of value) {
      for (const item of batch) {
        yield separator
        separator = ','
        yield* serializeBatchedChunks(item, true)
      }
    }
    yield ']'
    return
  }

  if (!value || typeof value !== 'object' || !Object.values(value).some(isAsyncIterable)) {
    yield* serializeJsonChunks(value, inArray)
    return
  }

  yield '{'
  let separator = ''
  for (const [key, propertyValue] of Object.entries(value)) {
    if (propertyValue === undefined) continue
    yield `${separator}${JSON.stringify(key)}:`
    separator = ','
    yield* serializeBatchedChunks(propertyValue)
  }
  yield '}'
}

export async function* createJsonStreamFromSections(
  sections: Array<{ key: string; collect: () => Promise<unknown> }>
): AsyncGenerator<string> {
  let output = '{'

  for (const [index, section] of sections.entries()) {
    output += `${index > 0 ? ',' : ''}${JSON.stringify(section.key)}:`
    // Send what is ready, as collecting a section can take a while.
    yield output
    output = ''

    for await (const chunk of serializeBatchedChunks(await section.collect())) {
      output += chunk
      if (output.length >= OUTPUT_CHUNK_LENGTH) {
        yield output
        output = ''
      }
    }
  }

  yield `${output}}`
}
