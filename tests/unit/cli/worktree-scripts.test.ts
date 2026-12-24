import { execFileSync, spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

/**
 * Runs the real bin/worktree-*.sh scripts in a throwaway repository with a
 * local origin. `docker` and `pnpm` are stubs: a "database" is a file holding
 * its applied migration names.
 */

const REPO_ROOT = resolve(__dirname, '../../..')
const TEMPLATE = 'watts_wt_template'

const DOCKER_STUB = `#!/usr/bin/env bash
db_dir="$STUB_STATE/db"
case "$1" in
  info) exit 0 ;;
  ps) echo watts-postgres; exit 0 ;;
esac
[[ "$*" == *pg_isready* ]] && exit 0
# An interactive exec reads the caller's stdin.
[[ "$2" == "-i" ]] && cat >/dev/null
db=""
prev=""
for arg in "$@"; do
  [[ "$prev" == "-d" ]] && db="$arg"
  prev="$arg"
done
sql="$prev"
echo "sql $sql" >>"$STUB_STATE/log"
quoted() { printf '%s' "$sql" | cut -d'"' -f"$1"; }
case "$sql" in
  "SELECT 1 FROM pg_database"*)
    name="\${sql#*datname=\\'}"
    [[ -f "$db_dir/\${name%\\'}" ]] && echo 1
    exit 0 ;;
  "CREATE DATABASE"*TEMPLATE*)
    [[ -n "\${STUB_FAIL_CLONE:-}" ]] && exit 1
    cp "$db_dir/$(quoted 4)" "$db_dir/$(quoted 2)" ;;
  "CREATE DATABASE"*) : >"$db_dir/$(quoted 2)" ;;
  "DROP DATABASE"*) rm -f "$db_dir/$(quoted 2)" ;;
  "ALTER DATABASE"*) mv "$db_dir/$(quoted 2)" "$db_dir/$(quoted 4)" ;;
  "SELECT migration_name"*) cat "$db_dir/$db" ;;
esac
`

const PNPM_STUB = `#!/usr/bin/env bash
echo "pnpm $* CI=\${CI:-unset}" >>"$STUB_STATE/log"
[[ "$1" == "test:unit" ]] && echo "workers $VITEST_MAX_WORKERS" >>"$STUB_STATE/log"
case "$*" in
  *seed-dev-user*)
    # An empty DATABASE_URL would override the one in the worktree's .env.
    [[ -z "\${STUB_FAIL_SEED:-}" && "\${DATABASE_URL-unset}" != "" ]] || exit 1 ;;
  install*) mkdir -p node_modules ;;
  "exec prisma migrate deploy")
    [[ -n "\${STUB_FAIL_MIGRATE:-}" ]] && exit 1
    name="\${DATABASE_URL##*/}"
    ls prisma/migrations >"$STUB_STATE/db/\${name%%\\?*}" ;;
  "exec nuxt prepare")
    [[ -z "\${STUB_FAIL_PREPARE:-}" ]] || exit 1
    mkdir -p .nuxt && touch .nuxt/tsconfig.json ;;
esac
`

let root: string
let main: string
let env: NodeJS.ProcessEnv

function write(path: string, content: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
}

function setDb(name: string, migrations: string[]) {
  write(join(root, 'state/db', name), migrations.map((m) => `${m}\n`).join(''))
}

function readDb(name: string) {
  const file = join(root, 'state/db', name)
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : null
}

function stubLog() {
  const file = join(root, 'state/log')
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []
}

function run(script: string, args: string[] = [], extraEnv: NodeJS.ProcessEnv = {}) {
  const result = spawnSync('bash', [join(main, 'bin', script), ...args], {
    cwd: main,
    env: { ...env, ...extraEnv },
    encoding: 'utf8',
    input: ''
  })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'worktree-scripts-'))
  main = join(root, 'main')

  env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(CW_|GIT_|DATABASE_URL|CI$)/.test(key))
  )
  Object.assign(env, {
    PATH: `${join(root, 'stubs')}:${process.env.PATH}`,
    STUB_STATE: join(root, 'state'),
    CW_WT_ROOT: join(root, 'wt'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'worktree-test',
    GIT_AUTHOR_EMAIL: 'worktree-test@example.com',
    GIT_COMMITTER_NAME: 'worktree-test',
    GIT_COMMITTER_EMAIL: 'worktree-test@example.com'
  })

  mkdirSync(join(root, 'state/db'), { recursive: true })
  for (const [name, body] of [
    ['docker', DOCKER_STUB],
    ['pnpm', PNPM_STUB]
  ] as const) {
    write(join(root, 'stubs', name), body)
    chmodSync(join(root, 'stubs', name), 0o755)
  }

  cpSync(join(REPO_ROOT, 'bin'), join(main, 'bin'), { recursive: true })
  write(join(main, 'prisma/migrations/001_init/migration.sql'), '')
  write(join(main, 'prisma/migrations/002_more/migration.sql'), '')
  write(join(main, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n')
  write(join(main, 'package.json'), '{}\n')
  write(join(main, 'nuxt.config.ts'), '\n')
  write(join(main, 'scripts/seed-dev-user.ts'), '\n')
  write(join(main, '.gitignore'), 'node_modules\n.nuxt\n.env\n')

  git(root, 'init', '--quiet', '--bare', '--initial-branch=develop', 'origin.git')
  git(main, 'init', '--quiet', '--initial-branch=develop')
  git(main, 'add', '-A')
  git(main, 'commit', '--quiet', '-m', 'initial')
  git(main, 'remote', 'add', 'origin', join(root, 'origin.git'))
  git(main, 'push', '--quiet', 'origin', 'develop')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('worktree-up.sh template database', () => {
  it('clones a template that is behind and applies the missing migrations', () => {
    setDb(TEMPLATE, ['001_init'])

    const { status, output } = run('worktree-up.sh', ['CW-101'])

    expect(status, output).toBe(0)
    expect(output).toContain('1 migration(s) behind')
    expect(stubLog()).toContain(`sql CREATE DATABASE "watts_wt_cw_101" TEMPLATE "${TEMPLATE}"`)
    expect(readDb('watts_wt_cw_101')).toEqual(['001_init', '002_more'])
  })

  it('refuses a template with migrations that are not in git', () => {
    setDb(TEMPLATE, ['001_init', '999_phantom'])

    const { status, output } = run('worktree-up.sh', ['CW-101'])

    expect(status, output).toBe(0)
    expect(stubLog().filter((line) => line.includes('TEMPLATE "'))).toEqual([])
    expect(readDb('watts_wt_cw_101')).toEqual(['001_init', '002_more'])
  })

  it('says how to build a missing template', () => {
    const { status, output } = run('worktree-up.sh', ['CW-101'])

    expect(status, output).toBe(0)
    expect(output).toContain(`no template database ${TEMPLATE}`)
    expect(output).toContain('bin/worktree-warm.sh')
  })
})

describe('template rebuild', () => {
  it('keeps the old template when the build fails', () => {
    setDb(TEMPLATE, ['001_init'])

    const { status, output } = run('worktree-warm.sh', [], { STUB_FAIL_MIGRATE: '1' })

    expect(status, output).not.toBe(0)
    expect(readDb(TEMPLATE)).toEqual(['001_init'])
  })

  it('swaps the new template in only after it is migrated and seeded', () => {
    setDb(TEMPLATE, ['001_init'])

    const { status, output } = run('worktree-warm.sh')

    expect(status, output).toBe(0)
    const log = stubLog()
    const seeded = log.findIndex((line) => line.includes('seed-dev-user'))
    const dropped = log.findIndex((line) => line.includes(`DROP DATABASE IF EXISTS "${TEMPLATE}"`))
    expect(dropped).toBeGreaterThan(seeded)
    expect(readDb(TEMPLATE)).toEqual(['001_init', '002_more'])
    expect(readDb(`${TEMPLATE}_build`)).toBeNull()
  })

  it('falls back to an empty database when the clone fails', () => {
    setDb(TEMPLATE, ['001_init', '002_more'])

    const { status, output } = run('worktree-up.sh', ['CW-101'], { STUB_FAIL_CLONE: '1' })

    expect(status, output).toBe(0)
    expect(output).toContain('continuing from an empty database')
    expect(readDb('watts_wt_cw_101')).toEqual(['001_init', '002_more'])
  })
})

describe('shared helpers', () => {
  const common = () => join(main, 'bin/worktree-common.sh')

  it("leaves the caller's stdin alone", () => {
    setDb(TEMPLATE, ['001_init'])
    const output = execFileSync(
      'bash',
      [
        '-c',
        `source "${common()}"; psql_run 'SELECT 1' >/dev/null; applied_migrations ${TEMPLATE} >/dev/null; cat`
      ],
      { env, encoding: 'utf8', input: 'x\ny\nz\n' }
    )

    expect(output).toBe('x\ny\nz\n')
  })

  it('checks ports with ss when lsof is missing, and fails without either', () => {
    const tools = join(root, 'tools')
    for (const name of ['awk', 'git']) {
      mkdirSync(tools, { recursive: true })
      symlinkSync(execFileSync('which', [name], { encoding: 'utf8' }).trim(), join(tools, name))
    }
    const bash = execFileSync('which', ['bash'], { encoding: 'utf8' }).trim()
    const check = (port: number) =>
      spawnSync(bash, ['-c', `source "${common()}"; port_in_use ${port}`], {
        env: { ...env, PATH: tools },
        encoding: 'utf8'
      })

    const neither = check(3301)
    expect(neither.status).not.toBe(0)
    expect(neither.stderr).toContain('install lsof or ss')

    write(
      join(tools, 'ss'),
      `#!${bash}\necho 'State Recv-Q Send-Q Local Peer'\necho 'LISTEN 0 511 [::]:3301 [::]:*'\n`
    )
    chmodSync(join(tools, 'ss'), 0o755)
    expect(check(3301).status).toBe(0)
    expect(check(301).status).toBe(1)
  })

  it('prints a seed retry command that runs as pasted', () => {
    const { output } = run('worktree-up.sh', ['CW-101'], { STUB_FAIL_SEED: '1' })
    const command = output.match(/you run: (.*)$/m)?.[1] ?? ''

    expect(command).toContain('seed-dev-user')
    expect(spawnSync('bash', ['-c', command], { env }).status).toBe(0)
  })
})

describe('nuxt prepare', () => {
  const prepares = () =>
    stubLog().filter((line) => line.startsWith('pnpm exec nuxt prepare')).length
  const up = (args: string[] = [], extraEnv: NodeJS.ProcessEnv = {}) => {
    const { status, output } = run('worktree-up.sh', ['CW-101', ...args], extraEnv)
    expect(status, output).toBe(0)
  }

  it('runs on a refresh only when its inputs changed or it is forced', () => {
    up()
    up()
    expect(prepares()).toBe(1)

    up(['--force-prepare'])
    expect(prepares()).toBe(2)

    writeFileSync(join(root, 'wt/CW-101/nuxt.config.ts'), '// changed\n')
    up()
    expect(prepares()).toBe(3)
  })

  it('runs again after a failed run', () => {
    up([], { STUB_FAIL_PREPARE: '1' })
    up()
    expect(prepares()).toBe(2)
  })
})

describe('dependency install', () => {
  const calls = (prefix: string) => stubLog().filter((line) => line.startsWith(`pnpm ${prefix}`))
  const up = (ticket: string, ...args: string[]) => {
    const { status, output } = run('worktree-up.sh', [ticket, ...args])
    expect(status, output).toBe(0)
  }

  it('installs once without CI and leaves generating to postinstall', () => {
    up('CW-101')

    expect(calls('install')).toEqual([expect.stringMatching(/confirmModulesPurge=false CI=unset$/)])
    expect(calls('exec prisma generate')).toEqual([])
  })

  it('generates the client when the install is skipped or node_modules is cloned', () => {
    up('CW-101')
    up('CW-101')
    expect(calls('exec prisma generate')).toHaveLength(1)

    cpSync(join(main, 'pnpm-lock.yaml'), join(root, 'wt/.warm/pnpm-lock.yaml'))
    mkdirSync(join(root, 'wt/.warm/node_modules'), { recursive: true })
    up('CW-102', '--clone-node-modules')

    expect(calls('install')).toHaveLength(1)
    expect(calls('exec prisma generate')).toHaveLength(2)
  })
})

describe('parallel provisioning', () => {
  const upAsync = (ticket: string) =>
    new Promise<{ status: number | null; output: string }>((done) => {
      const child = spawn('bash', [join(main, 'bin/worktree-up.sh'), ticket], { cwd: main, env })
      let output = ''
      child.stdout.on('data', (chunk) => (output += chunk))
      child.stderr.on('data', (chunk) => (output += chunk))
      child.on('close', (status) => done({ status, output }))
    })

  it('provisions eight tickets at once, each tracking the base branch', async () => {
    const tickets = Array.from({ length: 8 }, (_, i) => `CW-${101 + i}`)

    const results = await Promise.all(tickets.map(upAsync))

    for (const [i, { status, output }] of results.entries()) {
      expect(status, output).toBe(0)
      expect(git(join(root, 'wt', tickets[i]!), 'rev-parse', '--abbrev-ref', '@{u}')).toBe(
        'origin/develop'
      )
    }
  })

  it('refreshes a worktree while git is still adding another one', () => {
    expect(run('worktree-up.sh', ['CW-101']).status).toBe(0)
    expect(run('worktree-up.sh', ['CW-102']).status).toBe(0)
    // A `locked` entry that git cannot read, as one that `git worktree add` is
    // just removing: every command that lists the worktrees dies on it.
    mkdirSync(join(main, '.git/worktrees/CW-102/locked'))

    const { status, output } = run('worktree-up.sh', ['CW-101'])

    expect(status, output).toBe(0)
  })

  it('gives up with a clear error when the lock stays taken', () => {
    mkdirSync(join(main, '.git/worktree-git.lock'))

    const { status, output } = run('worktree-up.sh', ['CW-101'], { CW_LOCK_TIMEOUT: '1' })

    expect(status).not.toBe(0)
    expect(output).toContain('remove the stale lock')
    expect(existsSync(join(root, 'wt/CW-101'))).toBe(false)
  })
})

describe('worktree-down.sh --delete-branch without the worktree directory', () => {
  const branches = () => git(main, 'branch', '--format=%(refname:short)').split('\n')
  const upThenDelete = () => {
    expect(run('worktree-up.sh', ['CW-101', 'fix', 'slug']).status).toBe(0)
    rmSync(join(root, 'wt/CW-101'), { recursive: true })
  }
  const down = () => run('worktree-down.sh', ['CW-101', '--delete-branch'])

  it('deletes the branch git still records for it', () => {
    upThenDelete()

    const { status, output } = down()

    expect(status, output).toBe(0)
    expect(branches()).not.toContain('fix/CW-101-slug')
  })

  it('says the flag was ignored once git has forgotten the branch', () => {
    upThenDelete()
    git(main, 'worktree', 'prune')

    const { status, output } = down()

    expect(status, output).toBe(0)
    expect(output).toContain('--delete-branch ignored')
    expect(branches()).toContain('fix/CW-101-slug')
  })
})

describe('worktree-dev.sh', () => {
  it('does not claim to know what holds a busy port', () => {
    expect(run('worktree-up.sh', ['CW-101']).status).toBe(0)
    write(join(root, 'stubs/lsof'), '#!/usr/bin/env bash\nexit 0\n')
    chmodSync(join(root, 'stubs/lsof'), 0o755)

    const result = spawnSync('bash', [join(root, 'wt/CW-101/bin/worktree-dev.sh')], {
      env,
      encoding: 'utf8'
    })

    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain("likely CW-101's dev server, or an unrelated process")
  })
})

describe('worktree-verify.sh (CW-774)', () => {
  it('limits the test workers by CPUs and available memory', () => {
    const workers = (cpus: number, memoryMb: number) =>
      execFileSync(
        'bash',
        ['-c', 'source "$0"; test_workers "$1" "$2"', join(main, 'bin/worktree-common.sh')].concat(
          String(cpus),
          String(memoryMb)
        ),
        { env, encoding: 'utf8' }
      ).trim()
    expect(workers(8, 32_000)).toBe('4')
    expect(workers(8, 5_000)).toBe('2')
    expect(workers(8, 1_800)).toBe('1')
    expect(workers(1, 32_000)).toBe('1')
  })

  it('runs every check, and keeps a number of workers that is already set', () => {
    const { status, output } = run('worktree-verify.sh', [], { VITEST_MAX_WORKERS: '3' })
    expect(output).toContain('with 3 worker(s)')
    expect(status).toBe(0)
    expect(stubLog().map((line) => line.replace(/ CI=.*/, ''))).toEqual([
      'pnpm lint',
      'pnpm typecheck',
      'pnpm test:unit',
      'workers 3'
    ])
  })

  it('runs only the tests that are named', () => {
    const { status } = run('worktree-verify.sh', ['tests/unit/a.test.ts'], {
      VITEST_MAX_WORKERS: ''
    })
    expect(status).toBe(0)
    const log = stubLog()
    expect(log[0]).toContain('pnpm test:unit tests/unit/a.test.ts')
    expect(log[1]).toMatch(/^workers [1-9]\d*$/)
    expect(log).toHaveLength(2)
  })
})
