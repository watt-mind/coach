/**
 * Converts the live Dokploy stack to blue-green (docs/04-guides/deployment.md).
 *
 *   pnpm exec tsx scripts/deploy/convert.ts prepare   adds both copies, still stopped. Visitors stay where they are
 *   pnpm exec tsx scripts/deploy/convert.ts finish    removes the old service, after the second release
 *
 * The stack file is kept in Dokploy and holds secrets, so it is changed in place and never printed.
 */
import { pathToFileURL } from 'node:url'
import { parseDocument } from 'yaml'
import type { Document } from 'yaml'
import { CHECK_HEADER, CHECK_PATHS, PRIORITY, parseConfig } from './config.ts'
import type { Active, Color, ReleaseConfig } from './config.ts'
import { Dokploy, readSettings, writeSettings } from './dokploy.ts'
import { settingsFor, writeOutputs } from './release.ts'

const COLORS: Color[] = ['blue', 'green']
const ENVIRONMENT = 'x-app-environment'
const NETWORK = 'dokploy-network'

/** Runs in the container. Asks only if the server answers: a slow database must not restart the app. */
const HEALTHCHECK = {
  test: [
    'CMD',
    'node',
    '-e',
    "require('net').connect(process.env.PORT||3000,'127.0.0.1').on('connect',()=>process.exit(0)).on('error',()=>process.exit(1))"
  ],
  interval: '5s',
  timeout: '4s',
  retries: 3,
  // Migrations run before the server starts.
  start_period: '300s'
}

/**
 * Every route to a host must have the same TLS options. If they differ, Traefik
 * uses its defaults for that host, which would switch off Cloudflare's origin check.
 */
export function traefikLabels(stackName: string, copy: Active, config: ReleaseConfig): string[] {
  const name = `${stackName}-${copy}`
  const priority = copy === 'legacy' ? PRIORITY.legacy : `\${${copy.toUpperCase()}_PRIORITY}`
  const route = (id: string, rule: string, routePriority: string, middlewares: string[]) => [
    `traefik.http.routers.${id}.rule=${rule}`,
    `traefik.http.routers.${id}.entrypoints=websecure`,
    `traefik.http.routers.${id}.service=${name}`,
    `traefik.http.routers.${id}.priority=${routePriority}`,
    `traefik.http.routers.${id}.tls.certresolver=${config.certResolver}`,
    ...(config.tlsOptions ? [`traefik.http.routers.${id}.tls.options=${config.tlsOptions}`] : []),
    ...(middlewares.length
      ? [`traefik.http.routers.${id}.middlewares=${middlewares.join(',')}`]
      : [])
  ]

  const labels = [
    'traefik.enable=true',
    `traefik.swarm.network=${NETWORK}`,
    `traefik.http.services.${name}.loadbalancer.server.port=${config.port}`
  ]
  config.hosts.forEach((host, index) => {
    const id = `${name}-${index}`
    labels.push(
      ...route(id, `Host(\`${host}\`)`, priority, config.middlewares),
      `traefik.http.routers.${id}-http.rule=Host(\`${host}\`)`,
      `traefik.http.routers.${id}-http.entrypoints=web`,
      `traefik.http.routers.${id}-http.service=${name}`,
      `traefik.http.routers.${id}-http.priority=${priority}`,
      `traefik.http.routers.${id}-http.middlewares=redirect-to-https@file`
    )
  })
  const checkMiddlewares = config.checkMiddlewares ?? config.middlewares
  const paths = CHECK_PATHS.map((path) => `Path(\`${path}\`)`).join(' || ')
  const checkRule = (value: string) =>
    `Host(\`${config.hosts[0]}\`) && Header(\`${CHECK_HEADER}\`, \`${value}\`) && (${paths})`
  if (copy !== 'legacy') {
    labels.push(...route(`${name}-check`, checkRule(copy), PRIORITY.check, checkMiddlewares))
  }
  if (config.checkMiddlewares) {
    // "1" in front of the priority: above every visitor route, in the same order as those.
    labels.push(...route(`${name}-visitor`, checkRule('visitor'), `1${priority}`, checkMiddlewares))
  }
  return labels
}

function parse(composeFile: string): Document {
  const doc = parseDocument(composeFile)
  // The parser's own message quotes the line, which can hold a secret.
  if (doc.errors.length) throw new Error('The stack file in Dokploy is not valid YAML.')
  return doc
}

/** Dokploy adds this network only to a service with a domain, and `prepare` deletes the domains. */
function joinTraefikNetwork(doc: Document, service: string) {
  const networks = doc.toJS().services[service].networks ?? []
  const joined = Array.isArray(networks) ? networks.includes(NETWORK) : NETWORK in networks
  if (!joined) {
    const all = Array.isArray(networks) ? [...networks, NETWORK] : { ...networks, [NETWORK]: {} }
    doc.setIn(['services', service, 'networks'], doc.createNode(all))
  }
  if (!doc.hasIn(['networks', NETWORK])) {
    if (!doc.get('networks')) doc.set('networks', doc.createNode({}))
    doc.setIn(['networks', NETWORK], doc.createNode({ external: true }))
  }
}

const splitImage = (image: string) => {
  const match = image.match(/^(.+\/[^:@]+):([^:@/]+)$/)
  if (!match) throw new Error('The images in the stack file must have a tag and no digest.')
  return { repository: match[1]!, tag: match[2]! }
}

export const isConverted = (composeFile: string, config: ReleaseConfig) =>
  parse(composeFile).hasIn(['services', `${config.app}-blue`])

export function prepareStack(composeFile: string, stackName: string, config: ReleaseConfig) {
  const doc = parse(composeFile)
  const service = doc.getIn(['services', config.app])
  const worker = doc.getIn(['services', config.worker])
  if (!service || !worker)
    throw new Error('The stack file does not have the app or the worker service.')
  if (isConverted(composeFile, config)) throw new Error('The stack is already converted.')

  joinTraefikNetwork(doc, config.app)
  const stack = doc.toJS()
  const app = stack.services[config.app]
  const { repository, tag } = splitImage(app.image)
  const workerImage = splitImage(stack.services[config.worker].image)

  // One list of settings for both copies. Swarm fills in the name of the service.
  const release = '{{.Service.Name}}'
  const environment = Array.isArray(app.environment)
    ? [...app.environment, `RELEASE_SERVICE=${release}`]
    : { ...app.environment, RELEASE_SERVICE: release }
  const shared = doc.createNode(environment)
  shared.anchor = 'app_environment'
  doc.set(ENVIRONMENT, shared)

  for (const color of COLORS) {
    const name = color.toUpperCase()
    const { environment: _own, ...rest } = app
    const copy = doc.createNode(
      {
        ...rest,
        image: `${repository}:\${${name}_TAG}`,
        healthcheck: HEALTHCHECK,
        stop_grace_period: '45s',
        deploy: {
          ...app.deploy,
          replicas: `\${${name}_REPLICAS}`,
          update_config: { order: 'start-first', failure_action: 'rollback', monitor: '15s' },
          labels: traefikLabels(stackName, color, config)
        }
      },
      { aliasDuplicateObjects: false }
    )
    doc.setIn(['services', `${config.app}-${color}`], copy)
    doc.setIn(['services', `${config.app}-${color}`, 'environment'], doc.createAlias(shared as any))
  }

  // Only labels and the update order change here. Swarm does not restart a container for those.
  const labels = traefikLabels(stackName, 'legacy', config)
  doc.setIn(['services', config.app, 'deploy', 'labels'], doc.createNode(labels))
  doc.setIn(
    ['services', config.app, 'deploy', 'update_config'],
    doc.createNode({ order: 'start-first', failure_action: 'rollback' })
  )
  doc.setIn(['services', config.worker, 'image'], `${workerImage.repository}:\${WORKER_TAG}`)

  return {
    composeFile: moveToTop(doc, ENVIRONMENT).toString({ lineWidth: 0 }),
    settings: {
      ...settingsFor('legacy', workerImage.tag),
      LEGACY_TAG: tag,
      BLUE_TAG: tag,
      GREEN_TAG: tag,
      BLUE_REPLICAS: '0',
      GREEN_REPLICAS: '0'
    }
  }
}

/** An anchor has to come before its aliases. */
function moveToTop(doc: Document, name: string): Document {
  const items = (doc.contents as any).items as { key: { value: string } }[]
  const index = items.findIndex((item) => item.key.value === name)
  items.unshift(...items.splice(index, 1))
  return doc
}

export function finishStack(composeFile: string, config: ReleaseConfig): string {
  const doc = parse(composeFile)
  if (!isConverted(composeFile, config)) throw new Error('The stack is not converted yet.')
  doc.deleteIn(['services', config.app])
  return doc.toString({ lineWidth: 0 })
}

async function main() {
  const config = parseConfig(process.env.RELEASE_CONFIG)
  const apiKey = process.env.DOKPLOY_API_KEY
  if (!apiKey) throw new Error('DOKPLOY_API_KEY is not set for this GitHub environment.')
  const dokploy = new Dokploy({ url: config.dokployUrl, apiKey, composeId: config.composeId })
  const stack = await dokploy.read()
  if (stack.composeStatus === 'running')
    throw new Error('Another deployment is running in Dokploy.')

  // Both actions can run again if the deployment after the change failed.
  if (process.argv[2] === 'prepare') {
    const again =
      isConverted(stack.composeFile, config) && readSettings(stack.env).ACTIVE_COLOR === 'legacy'
    if (!again) {
      const { composeFile, settings } = prepareStack(stack.composeFile, stack.appName, config)
      await dokploy.update({ composeFile, env: writeSettings(stack.env, settings) })
    }
    // Dokploy adds its own routes for these at every deployment, without the settings of ours.
    for (const domain of stack.domains ?? []) await dokploy.deleteDomain(domain.domainId)
    await dokploy.deploy(stack, 'Prepare blue-green')
    console.log(
      'Converted. Visitors still get the old service. The next release starts the first copy.'
    )
  } else if (process.argv[2] === 'finish') {
    const settings = readSettings(stack.env)
    const releases = [settings.BLUE_TAG, settings.GREEN_TAG].filter((tag) =>
      tag?.startsWith('sha-')
    )
    if (settings.ACTIVE_COLOR === 'legacy' || releases.length < 2) {
      throw new Error('Release twice first. Until then the old service is the only way back.')
    }
    await dokploy.update({
      composeFile: finishStack(stack.composeFile, config),
      env: writeSettings(stack.env, { LEGACY_TAG: '' })
    })
    await dokploy.deploy(stack, 'Finish blue-green')
    writeOutputs({ ...settings, LEGACY_TAG: '' })
    console.log('The old service is gone.')
  } else {
    throw new Error('Use: prepare or finish.')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`::error::${error instanceof Error ? error.message : error}`)
    process.exitCode = 1
  })
}
