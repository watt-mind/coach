/**
 * During a blue-green release the previous version keeps serving visitors on the
 * schema that the new version has just migrated, and a rollback puts it back on
 * that schema. So a migration must not break the version before it: expand in one
 * release, contract in a later one. See docs/04-guides/deployment.md.
 */
const BREAKING: [RegExp, string][] = [
  [/\bDROP\s+TABLE\b/i, 'drops a table'],
  [/\bDROP\s+COLUMN\b/i, 'drops a column'],
  [/\bDROP\s+TYPE\b/i, 'drops a type'],
  [/\bRENAME\s+(TO|COLUMN|VALUE)\b/i, 'renames something'],
  [/\bSET\s+NOT\s+NULL\b/i, 'makes an existing column required'],
  [/\bALTER\s+COLUMN\s+\S+\s+(SET\s+DATA\s+)?TYPE\b/i, 'changes the type of a column']
]

const ADD_COLUMN = /\bADD\s+COLUMN\b[^,;]*/gi
const ACKNOWLEDGED = /^\s*--\s*blue-green-safe:\s*\S+/im

export function findBreakingChanges(sql: string): string[] {
  if (ACKNOWLEDGED.test(sql)) return []

  const statements = sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--.*$/gm, '')
  const found = BREAKING.filter(([pattern]) => pattern.test(statements)).map(([, what]) => what)

  const requiredWithoutDefault = (statements.match(ADD_COLUMN) ?? []).some(
    (column) => /\bNOT\s+NULL\b/i.test(column) && !/\b(DEFAULT|GENERATED)\b/i.test(column)
  )
  if (requiredWithoutDefault) found.push('adds a required column without a default')

  return found
}
