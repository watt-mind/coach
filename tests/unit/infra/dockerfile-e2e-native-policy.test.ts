import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(resolve(__dirname, '../../..', file), 'utf8')

/** The instructions of the `deps` stage that install native modules, without Dockerfile comments. */
function nativePolicy(file: string) {
  const stage =
    read(file)
      .split(/^FROM base AS deps$/m)[1]
      ?.split(/^FROM /m)[0] ?? ''
  const [instructions = '', script = ''] = stage
    .slice(stage.indexOf('ENV PNPM_CONFIG_SIDE_EFFECTS_CACHE'))
    .split("<<'EOS'\n")
  return {
    instructions: instructions
      .split('\n')
      .filter((line) => line && !line.startsWith('#'))
      .join('\n'),
    script: script.split('\nEOS\n')[0]
  }
}

describe('Dockerfile.e2e native dependency policy (CW-649)', () => {
  const production = nativePolicy('Dockerfile')
  const e2e = nativePolicy('Dockerfile.e2e')

  it('installs native modules exactly like the production image', () => {
    expect(e2e.instructions).toBe(production.instructions)
    expect(e2e.script).toBe(production.script)
  })

  it('refuses source builds by default and tests the binaries', () => {
    expect(e2e.instructions).toContain('ENV PNPM_CONFIG_SIDE_EFFECTS_CACHE="false"')
    expect(e2e.instructions).toContain('ARG ALLOW_NATIVE_SOURCE_BUILD=0')
    expect(e2e.script).toContain('export npm_config_node_gyp PATH')
    expect(e2e.script).toContain('native dependency smoke test: ok')
  })

  it('has no compiler in the shared base stage', () => {
    for (const file of ['Dockerfile', 'Dockerfile.e2e']) {
      const base = read(file).split(/^FROM base AS deps$/m)[0]
      expect(base).toContain('apt-get install -y openssl ca-certificates')
      expect(base).not.toMatch(/apt-get install.*(g\+\+|make|python3)/)
    }
  })
})
