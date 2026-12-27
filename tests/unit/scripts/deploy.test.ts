import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const script = path.resolve(__dirname, '../../../scripts/deploy/vm/deploy.sh')
const template = path.resolve(__dirname, '../../../scripts/deploy/vm/docker-compose.yml')
const OLD = `sha-${'a'.repeat(40)}`
const NEW = `sha-${'b'.repeat(40)}`

/** Answers like the stack would, from .env and the route that the script writes. */
const FAKE = `#!/usr/bin/env bash
setting() { sed -n "s/^$1=//p" .env; }
health() {
  local tag; tag=$(setting "\${1^^}_TAG")
  [ "$tag" = "$BROKEN_START" ] && exit 1
  echo '{"status":"ok","release":"'$1'","commit":"'\${tag#sha-}'","checks":{"redis":{"status":"ok"},"worker":{"status":"ok","commit":"'$(cat worker)'"}}}'
}
if [ "$(basename "$0")" = curl ]; then
  color=$(grep -oE 'dev-(blue|green)' proxy/active.yml); color=\${color#dev-}
  health "$color"
  exit
fi
echo "$*" >>calls
case "$*" in
  *'smoke.ts --local') color=\${4#app-}; [ "$(setting "\${color^^}_TAG")" != "$BROKEN_PAGE" ] ;;
  *'node -e'*) health "\${4#app-}" ;;
  *'port proxy 3000') echo 127.0.0.1:1 ;;
  *'up -d'*worker) [ "$(setting WORKER_TAG)" = "$BROKEN_WORKER" ] || setting WORKER_TAG | sed 's/sha-//' >worker ;;
esac
`

describe('a blue-green release on the Compose host', () => {
  let root: string
  let stack: string

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'deploy-'))
    stack = path.join(root, 'coach-watts-dev')
    mkdirSync(path.join(stack, 'proxy'), { recursive: true })
    mkdirSync(path.join(root, 'bin'))
    for (const name of ['docker', 'curl']) {
      writeFileSync(path.join(root, 'bin', name), FAKE)
      chmodSync(path.join(root, 'bin', name), 0o755)
    }
    writeFileSync(
      path.join(stack, '.env'),
      `SECRET=x\nBLUE_TAG=${OLD}\nGREEN_TAG=${OLD}\nWORKER_TAG=${OLD}\n`
    )
    writeFileSync(path.join(stack, 'proxy/active.yml'), '- url: http://coach-watts-dev-blue:3000\n')
    writeFileSync(path.join(stack, 'worker'), OLD.replace('sha-', ''))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  function run(command: string, faults: Record<string, string> = {}) {
    const { status, stdout, stderr } = spawnSync('bash', [script, 'dev'], {
      encoding: 'utf8',
      env: {
        PATH: `${root}/bin:${process.env.PATH}`,
        DEPLOY_ROOT: root,
        SSH_ORIGINAL_COMMAND: command,
        START_TRIES: '2',
        WORKER_TRIES: '2',
        WATCH_SECONDS: '0',
        DRAIN_SECONDS: '0',
        POLL_SECONDS: '0',
        ...faults
      }
    })
    const read = (file: string) => readFileSync(path.join(stack, file), 'utf8')
    return {
      status,
      output: stdout + stderr,
      active: /dev-(blue|green)/.exec(read('proxy/active.yml'))![1],
      env: Object.fromEntries(
        read('.env')
          .trim()
          .split('\n')
          .map((line) => line.split('='))
      ),
      calls: status === 2 ? '' : read('calls')
    }
  }

  it('moves visitors and the worker, then stops the previous copy', () => {
    const { status, output, active, env, calls } = run(`release ${NEW}`)
    expect(output).toContain(`commit=${'b'.repeat(40)}\nprevious=${'a'.repeat(40)}`)
    expect(status).toBe(0)
    expect(active).toBe('green')
    expect(env).toEqual({
      SECRET: 'x',
      BLUE_TAG: OLD,
      GREEN_TAG: NEW,
      WORKER_TAG: NEW,
      COMPOSE_PROFILES: 'green',
      PREVIOUS_TAG: OLD
    })
    expect(calls.indexOf('stop app-blue')).toBeGreaterThan(calls.indexOf('never worker'))
  })

  it.each(['BROKEN_START', 'BROKEN_PAGE'])('gives visitors nothing new after %s', (fault) => {
    const { status, output, active, env, calls } = run(`release ${NEW}`, { [fault]: NEW })
    expect(status).toBe(1)
    expect(output).toContain('Visitors were not affected')
    expect(active).toBe('blue')
    expect(env.WORKER_TAG).toBe(OLD)
    expect(calls).toContain('stop app-green')
    expect(calls).not.toContain('worker')
  })

  it('goes back when the worker does not start with the new version', () => {
    const { status, output, active, env, calls } = run(`release ${NEW}`, { BROKEN_WORKER: NEW })
    expect(status).toBe(1)
    expect(output).toContain('Visitors get the previous version again')
    expect(active).toBe('blue')
    expect(env).toMatchObject({ WORKER_TAG: OLD, COMPOSE_PROFILES: 'blue' })
    expect(env.PREVIOUS_TAG).toBeUndefined()
    expect(calls).toContain('stop app-green')
    expect(calls).not.toContain('stop app-blue')
  })

  it('rolls back to the version before, and forward again', () => {
    run(`release ${NEW}`)
    expect(run('rollback')).toMatchObject({
      status: 0,
      active: 'blue',
      env: { WORKER_TAG: OLD, PREVIOUS_TAG: NEW }
    })
    expect(run('rollback')).toMatchObject({ status: 0, active: 'green', env: { WORKER_TAG: NEW } })
  })

  it.each(['release develop', 'release', `release ${NEW}; id`, 'bash'])(
    'refuses "%s"',
    (command) => {
      expect(run(command)).toMatchObject({ status: 2, active: 'blue' })
    }
  )

  it('never lets testing and production find each other’s copies', () => {
    // Both stacks share a network, so the proxy must not use the service names.
    const compose = readFileSync(template, 'utf8')
    for (const color of ['blue', 'green']) {
      expect(compose).toContain(`aliases: [coach-watts-prod-${color}]`)
      expect(compose).toContain(`RELEASE_SERVICE: coach-watts-prod-${color}`)
    }
  })
})
