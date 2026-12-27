import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../..')

/** What the runtime image takes from the build, for example `server/` or `package.json`. */
const copied = [
  ...readFileSync(resolve(root, 'Dockerfile'), 'utf8').matchAll(
    /^COPY --from=builder \/app\/(\S+) \.\/\1$/gm
  )
].map(([, path]) => path!)

describe('files of the runtime image', () => {
  // These run from source, so a missing file only shows when the container starts.
  it.each(['cli/worker/index.ts', 'cli/worker/start.ts', 'cli/index.ts'])(
    'has every file that %s imports',
    async (entry) => {
      const { metafile } = await build({
        absWorkingDir: root,
        entryPoints: [entry],
        bundle: true,
        write: false,
        outdir: 'unused',
        metafile: true,
        platform: 'node',
        format: 'esm',
        packages: 'external',
        logLevel: 'silent'
      })
      const missing = Object.keys(metafile.inputs).filter(
        (file) => !copied.some((path) => file === path || file.startsWith(`${path}/`))
      )

      expect(copied).toContain('server')
      expect(missing).toEqual([])
    }
  )
})
