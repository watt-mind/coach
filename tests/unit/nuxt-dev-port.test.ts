import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

// Importing nuxt.config boots far more than this needs, so evaluate the one
// expression as written.
const config = readFileSync(resolve(__dirname, '../../nuxt.config.ts'), 'utf8')

function devPortExpression() {
  const source = ts.createSourceFile('nuxt.config.ts', config, ts.ScriptTarget.Latest, true)
  let expression: string | undefined
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && node.name.getText() === 'devServer') {
      const object = node.initializer as ts.ObjectLiteralExpression
      for (const property of object.properties ?? []) {
        if (ts.isPropertyAssignment(property) && property.name.getText() === 'port') {
          expression = property.initializer.getText()
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return expression!
}

const portFor = (env: NodeJS.ProcessEnv) =>
  new Function('process', `return ${devPortExpression()}`)({ env }) as number

describe('nuxt dev server port', () => {
  it('uses NUXT_PORT, then PORT, then 3099', () => {
    expect(portFor({ NUXT_PORT: '3305', PORT: '3306' })).toBe(3305)
    expect(portFor({ PORT: '3306' })).toBe(3306)
    expect(portFor({})).toBe(3099)
  })
})
