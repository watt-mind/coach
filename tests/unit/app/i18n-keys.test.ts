import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Component tests mock `$t` to return the key, so a mistyped key passes them.
 * This reads the source instead and checks every literal key against
 * `app/i18n/en`. Keys built at runtime are not checked.
 */
const appDir = resolve(__dirname, '../../../app')
const enDir = join(appDir, 'i18n/en')

function flatten(value: object, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) =>
    typeof child === 'object' && child !== null
      ? flatten(child, `${prefix}${key}.`)
      : [prefix + key]
  )
}

const keysByNs = new Map(
  readdirSync(enDir).map((file) => [
    file.replace(/\.json$/, ''),
    new Set(flatten(JSON.parse(readFileSync(join(enDir, file), 'utf8'))))
  ])
)

// Wrappers that bind `tr` to a fixed namespace.
const WRAPPERS: Record<string, string> = {
  useAdminStatsI18n: 'admin-stats',
  useCoachingI18n: 'coaching',
  useReportI18n: 'report'
}

/** `[namespace, key]` pairs for every literal translation lookup in a file. */
function usedKeys(source: string): [string, string][] {
  const found: [string, string][] = []
  const bindings = new Map<string, Set<string>>()
  const bind = (name: string, ns: string) =>
    bindings.set(name, (bindings.get(name) ?? new Set()).add(ns))

  for (const [, names, hook, ns] of source.matchAll(
    /const\s*\{([^}]*)\}\s*=\s*(useTranslate|useResolvedTranslate|useAppTranslate|use\w+I18n)\(\s*(?:'([\w-]+)')?/g
  )) {
    for (const entry of names!.split(',')) {
      const [name, alias] = entry.split(':').map((part) => part.trim())
      const bound =
        WRAPPERS[hook!] ?? (/^use(Resolved|App)?Translate$/.test(hook!) ? ns : undefined)
      if (bound && (name === 't' || name === 'tr')) bind(alias || name, bound)
    }
  }

  // A literal followed by `,` or `)` is a whole key; `'a_' + b` is not.
  for (const [name, namespaces] of bindings) {
    const call = new RegExp(
      `(?<![\\w$.])${name}(?:\\??\\.value)?\\(\\s*(['"\`])([\\w.-]+)\\1\\s*(?=[,)])`,
      'g'
    )
    for (const match of source.matchAll(call)) {
      // A file may bind the same name twice: the key has to be in one of them.
      const ns =
        [...namespaces].find((candidate) => keysByNs.get(candidate)?.has(match[2]!)) ??
        [...namespaces][0]!
      found.push([ns, match[2]!])
    }
  }

  // `{ key: 'x', ns: 'y' }`, in either order.
  for (const [object] of source.matchAll(/\{[^{}]*\bns:\s*'[\w-]+'[^{}]*\}/g)) {
    const key = object.match(/\bkey:\s*'([\w.-]+)'\s*[,}]/)?.[1]
    if (key) found.push([object.match(/\bns:\s*'([\w-]+)'/)![1]!, key])
  }

  return found
}

describe('translation keys', () => {
  const uses = (readdirSync(appDir, { recursive: true }) as string[])
    .filter((file) => /\.(vue|ts)$/.test(file))
    .flatMap((file) => {
      const path = join(appDir, file)
      return usedKeys(readFileSync(path, 'utf8')).map(([ns, key]) => ({
        file: relative(appDir, path),
        ns,
        key
      }))
    })

  it('collects literal keys and skips keys built at runtime', () => {
    expect(
      usedKeys(`
        const { t: tc } = useTranslate('common')
        tc('a'); tc.value('b', { n }); tc(\`c_\${id}\`); tc('d_' + id); tc(key)
        $t({ key: 'e', ns: 'goals' })
      `)
    ).toEqual([
      ['common', 'a'],
      ['common', 'b'],
      ['goals', 'e']
    ])
    expect(uses.length).toBeGreaterThan(1000)
  })

  it('every key used in app/ exists in app/i18n/en', () => {
    const missing = uses
      .filter(({ ns, key }) => !keysByNs.get(ns)?.has(key))
      .map(({ file, ns, key }) => `${ns}:${key} (${file})`)

    expect([...new Set(missing)].sort()).toEqual([])
  })
})
