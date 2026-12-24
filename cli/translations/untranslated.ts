import { Command } from 'commander'
import { existsSync, readdirSync, readFileSync } from 'fs'
import { basename, join, resolve } from 'path'
import chalk from 'chalk'

type Messages = Record<string, unknown>

function flatten(messages: Messages, prefix = ''): Map<string, unknown> {
  const result = new Map<string, unknown>()
  for (const [name, value] of Object.entries(messages)) {
    const key = prefix ? `${prefix}.${name}` : name
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      for (const [nested, text] of flatten(value as Messages, key)) result.set(nested, text)
    } else {
      result.set(key, value)
    }
  }
  return result
}

function readMessages(path: string): Map<string, unknown> {
  return existsSync(path) ? flatten(JSON.parse(readFileSync(path, 'utf8'))) : new Map()
}

// Admin pages stay in English (docs/04-guides/localization.md).
const ENGLISH_ONLY = ['admin-stats']

/** English keys without a text in the given language, per namespace. */
export function findUntranslated(root: string, lang: string, onlyNamespace?: string) {
  const missing = new Map<string, string[]>()
  const namespaces = readdirSync(join(root, 'en'))
    .filter((file) => file.endsWith('.json') && file !== '.json')
    .map((file) => basename(file, '.json'))
    .filter((ns) => (onlyNamespace ? ns === onlyNamespace : !ENGLISH_ONLY.includes(ns)))

  for (const ns of namespaces) {
    const translated = readMessages(join(root, lang, `${ns}.json`))
    const keys = [...readMessages(join(root, 'en', `${ns}.json`)).keys()].filter(
      (key) => !translated.get(key)
    )
    if (keys.length) missing.set(ns, keys)
  }
  return missing
}

const untranslatedCommand = new Command('untranslated')
  .description('List English keys in app/i18n that other languages have no text for')
  .option('--lang <codes>', 'Comma-separated language codes to check (default: all non-English)')
  .option('--namespace <ns>', 'Filter to a specific namespace')
  .action((options: { lang?: string; namespace?: string }) => {
    const root = resolve('app/i18n')
    const languages = options.lang
      ? options.lang.split(',').map((code) => code.trim())
      : readdirSync(root).filter((lang) => lang !== 'en')

    for (const lang of languages) {
      const missing = findUntranslated(root, lang, options.namespace)
      const total = [...missing.values()].reduce((sum, keys) => sum + keys.length, 0)
      if (total === 0) {
        console.log(chalk.green(`  ${lang}  ✓ fully translated`))
        continue
      }

      console.log(chalk.bold(`  ${lang}`) + chalk.red(`  ${total} untranslated`))
      for (const [ns, keys] of missing) {
        console.log(chalk.gray(`    ${ns} (${keys.length}):`))
        for (const key of keys.slice(0, 20)) console.log(`      ${key}`)
        if (keys.length > 20) console.log(chalk.gray(`      ... and ${keys.length - 20} more`))
      }
    }
  })

export default untranslatedCommand
