import pkg from './package.json'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WORKOUT_ICONS } from './app/utils/activity-types'
import { isLocalizedPublicPath, PREFIXED_LOCALES } from './shared/public-locale'
import { mergeTranslationFallback } from './shared/i18n-fallback'
import { activeNavIcon, getAppNavigation } from './app/utils/app-navigation'

const I18N_ROOT_DIR = fileURLToPath(new URL('./app/i18n', import.meta.url))
const VUE_CHARTJS_ENTRY = fileURLToPath(
  new URL('./app/utils/vue-chartjs-entry.ts', import.meta.url)
)

const NAV_ICONS = getAppNavigation({ nutritionEnabled: true, isCoach: true }).flatMap(
  ({ icon, pages }) => [icon, activeNavIcon(icon), ...pages.map((page) => page.icon)]
)

const TERMS = [
  'negative-split',
  'tempo',
  'threshold',
  'vo2max',
  'aerobic',
  'lactate',
  'cadence',
  'drafting',
  'bonk',
  'hydration',
  'endurance',
  'ultra',
  'interval',
  'fartlek',
  'base',
  'peak',
  'recovery',
  'zone2',
  'taper',
  'hillrepeat'
]

const ANIMALS = [
  'falcon',
  'cheetah',
  'wolf',
  'gazelle',
  'ibex',
  'husky',
  'orca',
  'condor',
  'marlin',
  'albatross',
  'caribou',
  'puma',
  'camel'
]

const sanitizeSlugPart = (input: string) =>
  input
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')

const makeSeededRng = (seed: string) => {
  let state = createHash('sha256').update(seed).digest().readUInt32BE(0) >>> 0
  return (min: number, max: number) => {
    state = (1664525 * state + 1013904223) >>> 0
    const range = max - min + 1
    return min + (state % range)
  }
}

const pickDeterministic = (list: string[], rng: (min: number, max: number) => number) =>
  sanitizeSlugPart(list[rng(0, list.length - 1)] as string)

const getBuildCodename = (seed: string) => {
  if (process.env.NUXT_PUBLIC_BUILD_CODENAME) {
    return sanitizeSlugPart(process.env.NUXT_PUBLIC_BUILD_CODENAME)
  }

  const rng = makeSeededRng(seed)
  const term = pickDeterministic(TERMS, rng)
  const animal = pickDeterministic(ANIMALS, rng)
  return `${term}-${animal}`
}

const getGitCommitHash = () => {
  if (process.env.NUXT_PUBLIC_COMMIT_HASH) {
    return process.env.NUXT_PUBLIC_COMMIT_HASH
  }
  if (process.env.COMMIT_SHA) {
    return process.env.COMMIT_SHA.substring(0, 7)
  }
  if (process.env.REVISION_ID) {
    return process.env.REVISION_ID.substring(0, 7)
  }
  if (process.env.SHORT_SHA) {
    return process.env.SHORT_SHA
  }
  if (process.env.BUILD_ID) {
    return process.env.BUILD_ID
  }
  return process.env.NODE_ENV === 'development' ? 'dev' : 'unknown'
}

const commitHash = getGitCommitHash()
const date = new Date()
const buildDate = date.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z'
const buildCodenameSeed =
  process.env.NUXT_PUBLIC_BUILD_CODENAME_SEED ||
  (commitHash !== 'unknown' ? `${pkg.version}:${commitHash}` : `${pkg.version}:${buildDate}`)
const buildCodename = getBuildCodename(buildCodenameSeed)
const buildVersion = `v${pkg.version}+${buildDate}.${commitHash}.${buildCodename}`

const sentryRelease = `${pkg.name}@${pkg.version}+${commitHash}`
const sentryEnabled = process.env.NODE_ENV === 'production' || process.env.SENTRY_ENABLED === 'true'

// Only the dev server may skip the login. The E2E stack must exercise the real one.
const authBypassUser =
  process.env.NODE_ENV === 'development' && process.env.E2E_MODE !== 'true'
    ? process.env.AUTH_BYPASS_USER || ''
    : ''

// https://nuxt.com/docs/api/configuration/nuxt-config
// The visitor agrees to usage statistics, not to advertising.
const GTAG_INIT_COMMANDS: ['consent', 'default', Record<string, 'granted' | 'denied'>][] = [
  [
    'consent',
    'default',
    {
      analytics_storage: 'granted',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied'
    }
  ]
]

export default defineNuxtConfig({
  hooks: {
    // The same page under each language prefix: /de/pricing next to /pricing.
    'pages:extend': (pages) => {
      const prefix = `/:locale(${PREFIXED_LOCALES.join('|')})`
      pages.push(
        ...pages
          .filter((page) => isLocalizedPublicPath(page.path))
          .map((page) => ({
            ...page,
            name: `localized-${String(page.name)}`,
            path: page.path === '/' ? prefix : prefix + page.path
          }))
      )
    },
    // Only the visitor's language is needed, so browsers must not fetch the others ahead.
    'build:manifest': (manifest) => {
      for (const [key, file] of Object.entries(manifest)) {
        if (/(^|\/)locale-messages\//.test(file.src ?? key)) file.prefetch = false
      }
    }
  },
  ignore: ['examples/**', 'coverage/**', 'backups/**'],
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },

  icon: {
    clientBundle: {
      // Bundle statically referenced icons plus dynamic nav and sport icons; server-sent
      // icon names (such as legacy notifications) still resolve from the local collections.
      scan: true,
      sizeLimitKb: 512,
      icons: [...new Set([...Object.values(WORKOUT_ICONS), ...NAV_ICONS])].map((name) =>
        name.replace(/^i-(material-symbols|ph|simple-icons)-/, '$1:')
      )
    }
  },

  app: {
    head: {
      title: 'Coach Watts',
      meta: [
        { charset: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        {
          name: 'description',
          content: 'An AI endurance coach that weighs your training, sleep, HRV and meals.'
        },
        { name: 'apple-mobile-web-app-title', content: 'Coach Watts' },
        { name: 'application-name', content: 'Coach Watts' },
        { property: 'og:site_name', content: 'Coach Watts' },
        { property: 'og:type', content: 'website' },
        { name: 'twitter:card', content: 'summary_large_image' },
        { name: 'twitter:site', content: '@coachwatts' },
        { name: 'mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-status-bar-style', content: 'default' }
      ],
      link: [
        { rel: 'icon', type: 'image/x-icon', href: '/favicon.ico' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
        { rel: 'manifest', href: '/manifest.json' }
      ],
      script: [
        {
          innerHTML: `
            (function() {
              window.addEventListener('error', function(event) {
                var errorText = event.message || '';
                if (
                  errorText.includes('Importing a module script failed') ||
                  errorText.includes('Failed to fetch dynamically imported module') ||
                  errorText.includes('loading chunk')
                ) {
                  var now = Date.now();
                  var lastReload = sessionStorage.getItem('chunk-error-reload');
                  if (lastReload && (now - parseInt(lastReload) < 10000)) return;
                  sessionStorage.setItem('chunk-error-reload', now.toString());
                  var url = new URL(window.location.href);
                  url.searchParams.set('reload', now.toString());
                  window.location.href = url.toString();
                }
              }, true);
            })();
          `.replace(/\s+/g, ' '),
          type: 'text/javascript'
        }
      ]
    }
  },

  modules: [
    '@nuxt/ui',
    '@nuxt/content',
    '@stefanobartoletti/nuxt-social-share',
    '@sidebase/nuxt-auth',
    '@nuxtjs/mdc',
    '@pinia/nuxt',
    'nuxt-gtag',
    'nuxt-api-shield',
    '@sentry/nuxt/module',
    '@nuxt/eslint',
    '@vue-email/nuxt'
  ],

  // Filled from the build at the first request. The production container runs without root, and
  // `/tmp` is a folder it can write to; the default is the app folder, which it can't.
  content: { database: { type: 'sqlite', filename: '/tmp/coach-watts-content.sqlite' } },

  // Always ship the real nuxt-gtag client plugin. Docker/CI builds do not have
  // NUXT_PUBLIC_GTAG_ID at build time; Dokploy injects it at runtime. Gating
  // `enabled` on the build-time env installed mocks forever and killed tracking.
  gtag: {
    enabled: true,
    initCommands: GTAG_INIT_COMMANDS,
    // Nothing loads before the visitor agrees: app/plugins/cookie-consent.client.ts starts it.
    initMode: 'manual',
    id: process.env.NUXT_PUBLIC_GTAG_ID || '',
    tags: [
      {
        id: process.env.NUXT_PUBLIC_GA_MEASUREMENT_ID || 'G-M3CJW4RW5S',
        initCommands: GTAG_INIT_COMMANDS
      }
    ]
  },

  vueEmail: {
    baseUrl: process.env.NUXT_PUBLIC_SITE_URL || 'https://app.coachwatts.com',
    emailsDir: 'app/emails'
  },

  colorMode: {
    preference: 'system',
    fallback: 'light'
  },

  socialShare: {
    baseUrl: process.env.NUXT_PUBLIC_SITE_URL || 'http://localhost:3099'
  },

  nitro: {
    // Part of the server bundle: the production image has no `public` folder.
    serverAssets: [
      {
        baseName: 'releases',
        dir: fileURLToPath(new URL('./public/content/releases', import.meta.url))
      }
    ],
    compressPublicAssets: process.env.SOURCEMAP !== 'false',
    // Gzipping every server chunk just to print its size takes ~10s.
    logging: { compressedSizes: process.env.SOURCEMAP !== 'false' },
    routeRules: {
      '/stories': { redirect: { to: '/', statusCode: 301 } },
      // The list of plans is part of the plan library since December 2026.
      // Onboarding reminders already sent link here
      '/settings/integrations': { redirect: '/settings/apps' },
      '/plans': { redirect: { to: '/library/plans', statusCode: 301 } },
      '/media/**': { headers: { 'cache-control': 'public, max-age=31536000, immutable' } },
      '/images/**': { headers: { 'cache-control': 'public, max-age=31536000, immutable' } },
      '/_nuxt/**': { headers: { 'cache-control': 'public, max-age=31536000, immutable' } },
      '/favicon.ico': { headers: { 'cache-control': 'public, max-age=86400' } },
      '/manifest.json': { headers: { 'cache-control': 'public, max-age=86400' } },
      '/apple-touch-icon.png': { headers: { 'cache-control': 'public, max-age=86400' } },
      '/icon.png': { headers: { 'cache-control': 'public, max-age=86400' } },
      '/api/_nuxt_icon/**': { headers: { 'cache-control': 'public, max-age=86400' } }
    },
    prerender: {
      crawlLinks: false,
      routes: []
    },
    hooks: {
      'prerender:routes'(routes) {
        routes.clear()
      }
    },
    experimental: {
      openAPI: process.env.SOURCEMAP !== 'false',
      websocket: true,
      tasks: true,
      asyncContext: true
    },
    openAPI:
      process.env.SOURCEMAP === 'false'
        ? (undefined as any)
        : {
            production: 'runtime',
            route: '/_openapi.json',
            meta: {
              title: 'Coach Watts API',
              description: 'AI-powered endurance coaching platform API',
              version: pkg.version
            },
            ui: {
              scalar: {
                route: '/_docs/scalar',
                theme: 'purple'
              },
              swagger: {
                route: '/_docs/swagger'
              }
            }
          },
    // Ensure unhead is properly bundled/traced
    externals: {
      // @vue-email/compiler dynamically loads vue-email at runtime.
      // Inline both so Nitro always ships them in production output.
      inline: ['unhead', '@vue-email/compiler', 'vue-email']
    },
    // Rate limit storage
    storage: {
      shield: {
        driver: 'memory'
      }
    },
    scheduledTasks: {
      '*/15 * * * *': ['shield:cleanBans'],
      '0 0 * * *': ['shield:cleanIpData']
    },
    imports: {
      imports: [
        {
          from: fileURLToPath(new URL('./server/utils/define-route-meta', import.meta.url)),
          name: 'defineRouteMeta',
          priority: 100
        }
      ]
    }
  },

  css: ['~/assets/css/main.css', '~/assets/css/accessibility.css'],

  auth: {
    originEnvKey: 'AUTH_ORIGIN',
    baseURL: '/api/auth',
    provider: {
      type: 'authjs'
    },
    sessionRefresh: {
      // Milliseconds: `true` means every second. Navigation and window focus refresh it too.
      enablePeriodically: 5 * 60 * 1000,
      enableOnWindowFocus: true
    }
  },

  runtimeConfig: {
    authOrigin: process.env.NUXT_AUTH_ORIGIN || 'http://localhost:3099',
    authBypassEnabled: !!authBypassUser,
    authBypassUser,
    authBypassName: authBypassUser ? process.env.AUTH_BYPASS_NAME || '' : '',

    // MCP server
    mcpEnabled: process.env.NUXT_MCP_ENABLED !== 'false',
    mcpExecutionEnabled: process.env.NUXT_MCP_EXECUTION_ENABLED !== 'false',
    mcpReadEnabled: process.env.NUXT_MCP_READ_ENABLED !== 'false',
    mcpWriteEnabled: process.env.NUXT_MCP_WRITE_ENABLED !== 'false',
    mcpAsyncEnabled: process.env.NUXT_MCP_ASYNC_ENABLED !== 'false',
    mcpDcrEnabled: process.env.NUXT_MCP_DCR_ENABLED !== 'false',
    mcpDcrOwnerUserId: process.env.NUXT_MCP_DCR_OWNER_USER_ID || '',
    mcpDcrOwnerEmail: process.env.NUXT_MCP_DCR_OWNER_EMAIL || '',
    mcpClientAllowlist: process.env.NUXT_MCP_CLIENT_ALLOWLIST || '',
    mcpDcrRateLimitPerHour: process.env.NUXT_MCP_DCR_RATE_LIMIT_PER_HOUR || '10',

    // Redis / DragonflyDB
    redisUrl: process.env.REDIS_URL || '',

    // Nutrition Feeder Service
    nutritionFeederUrl: process.env.NUTRITION_FEEDER_URL || 'https://feeds.coachwatts.com',
    nutritionFeederApiKey: process.env.NUTRITION_FEEDER_API_KEY || '',

    // Resend
    resendApiKey: process.env.RESEND_API_KEY || '',
    resendWebhookSecret: process.env.RESEND_WEBHOOK_SECRET || '',

    // Stripe Configuration
    stripeSecretKey: process.env.STRIPE_SECRET_KEY || '',
    stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
    stripeSupporterProductId: process.env.STRIPE_SUPPORTER_PRODUCT_ID || '',
    stripeSupporterMonthlyPriceId: process.env.STRIPE_SUPPORTER_MONTHLY_PRICE_ID || '',
    stripeSupporterAnnualPriceId: process.env.STRIPE_SUPPORTER_ANNUAL_PRICE_ID || '',
    stripeSupporterMonthlyEurPriceId: process.env.STRIPE_SUPPORTER_MONTHLY_EUR_PRICE_ID || '',
    stripeSupporterAnnualEurPriceId: process.env.STRIPE_SUPPORTER_ANNUAL_EUR_PRICE_ID || '',
    stripeProProductId: process.env.STRIPE_PRO_PRODUCT_ID || '',
    stripeProMonthlyPriceId: process.env.STRIPE_PRO_MONTHLY_PRICE_ID || '',
    stripeProAnnualPriceId: process.env.STRIPE_PRO_ANNUAL_PRICE_ID || '',
    stripeProMonthlyEurPriceId: process.env.STRIPE_PRO_MONTHLY_EUR_PRICE_ID || '',
    stripeProAnnualEurPriceId: process.env.STRIPE_PRO_ANNUAL_EUR_PRICE_ID || '',

    // RevenueCat and provider-neutral subscription reconciliation (server-only keys)
    revenueCatApiBaseUrl: process.env.REVENUECAT_API_BASE_URL || 'https://api.revenuecat.com/v1',
    revenueCatSecretApiKey: process.env.REVENUECAT_SECRET_API_KEY || '',
    revenueCatStripePublicApiKey: process.env.REVENUECAT_STRIPE_APP_PUBLIC_API_KEY || '',
    revenueCatWebhookAuthorization: process.env.REVENUECAT_WEBHOOK_AUTHORIZATION || '',
    revenueCatAcceptSandbox: process.env.REVENUECAT_ACCEPT_SANDBOX || 'false',
    subscriptionSupporterProductIds: process.env.SUBSCRIPTION_SUPPORTER_PRODUCT_IDS || '',
    subscriptionProProductIds: process.env.SUBSCRIPTION_PRO_PRODUCT_IDS || '',

    public: {
      siteUrl: process.env.NUXT_PUBLIC_SITE_URL || 'http://localhost:3099',
      version: pkg.version,
      commitHash,
      buildDate,
      buildCodename,
      buildVersion,
      sentryRelease,
      sentryEnabled,
      sentryDsn: process.env.SENTRY_DSN || '',
      authBypassEnabled: !!authBypassUser,
      authBypassUser,
      authBypassName: authBypassUser ? process.env.AUTH_BYPASS_NAME || '' : '',
      stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY || '',
      stripeSupporterMonthlyPriceId: process.env.STRIPE_SUPPORTER_MONTHLY_PRICE_ID || '',
      stripeSupporterAnnualPriceId: process.env.STRIPE_SUPPORTER_ANNUAL_PRICE_ID || '',
      stripeSupporterMonthlyEurPriceId: process.env.STRIPE_SUPPORTER_MONTHLY_EUR_PRICE_ID || '',
      stripeSupporterAnnualEurPriceId: process.env.STRIPE_SUPPORTER_ANNUAL_EUR_PRICE_ID || '',
      stripeProMonthlyPriceId: process.env.STRIPE_PRO_MONTHLY_PRICE_ID || '',
      stripeProAnnualPriceId: process.env.STRIPE_PRO_ANNUAL_PRICE_ID || '',
      stripeProMonthlyEurPriceId: process.env.STRIPE_PRO_MONTHLY_EUR_PRICE_ID || '',
      stripeProAnnualEurPriceId: process.env.STRIPE_PRO_ANNUAL_EUR_PRICE_ID || '',
      subscriptionsEnabled: process.env.NUXT_PUBLIC_SUBSCRIPTIONS_ENABLED !== 'false',
      nativeSubscriptionsEnabled: process.env.NUXT_PUBLIC_NATIVE_SUBSCRIPTIONS_ENABLED === 'true',
      stravaEnabled: process.env.NUXT_PUBLIC_STRAVA_ENABLED !== 'false',
      // Off for self-hosted servers without an Intervals.icu OAuth app: they connect with an API key.
      intervalsOauthEnabled: process.env.NUXT_PUBLIC_INTERVALS_OAUTH_ENABLED !== 'false',
      cartoApiKey: process.env.NUXT_PUBLIC_CARTO_API_KEY || '',
      // Sign in with Apple (Guideline 4.8) — true when Services ID + key env are present
      appleSignInEnabled: Boolean(
        process.env.NUXT_PUBLIC_APPLE_SIGN_IN_ENABLED === 'true' ||
        ((process.env.APPLE_ID || process.env.APPLE_CLIENT_ID) &&
          (process.env.APPLE_CLIENT_SECRET ||
            (process.env.APPLE_TEAM_ID &&
              process.env.APPLE_KEY_ID &&
              process.env.APPLE_PRIVATE_KEY)))
      ),
      gtag: {
        // Overridden at runtime by NUXT_PUBLIC_GTAG_ID (Dokploy). Empty at build
        // is fine — the client plugin no-ops until an id is present.
        id: process.env.NUXT_PUBLIC_GTAG_ID || '',
        enabled: true
      },
      realtimeBusEnabled: !!process.env.REDIS_URL
    }
  },

  // A worktree's generated .env sets NUXT_PORT; the main checkout stays on 3099.
  devServer: {
    port: Number(process.env.NUXT_PORT || process.env.PORT) || 3099
  },

  build: {
    transpile: [
      // Named imports from its CommonJS build fail during server rendering.
      '@googlemaps/polyline-codec',
      '@vue-leaflet/vue-leaflet',
      '@tolgee/vue',
      '@tolgee/web',
      '@tolgee/format-icu',
      '@modelcontextprotocol/server',
      '@modelcontextprotocol/node'
    ]
  },

  vite: {
    plugins: [
      {
        name: 'coach-lazy-chartjs',
        // Before Vite's own resolver, which would find the package itself
        enforce: 'pre',
        resolveId(source, importer) {
          if (source !== 'vue-chartjs' || !importer) return null
          const cleanImporter = importer.split('?')[0] || ''
          if (
            cleanImporter === VUE_CHARTJS_ENTRY ||
            cleanImporter.endsWith('/vue-chartjs-entry.ts')
          ) {
            return null
          }
          if (!cleanImporter.includes('/app/')) return null
          return VUE_CHARTJS_ENTRY
        }
      },
      {
        name: 'coach-i18n-fallback',
        load(id) {
          const cleanId = id.split('?')[0] || ''
          const match = /\/app\/locale-messages\/([a-z]{2})\.ts$/.exec(cleanId)
          if (!match) return null
          const locale = match[1]!
          if (locale === 'en') return null

          const enDir = join(I18N_ROOT_DIR, 'en')
          const localeDir = join(I18N_ROOT_DIR, locale)
          if (!existsSync(localeDir)) return null

          const enFiles = readdirSync(enDir).filter((file) => file.endsWith('.json'))
          const entries: Record<string, Record<string, unknown>> = {}

          for (const file of enFiles) {
            const enPath = join(enDir, file)
            const localePath = join(localeDir, file)
            this.addWatchFile(enPath)
            const enJson = JSON.parse(readFileSync(enPath, 'utf8')) as Record<string, unknown>
            let merged: Record<string, unknown>
            if (existsSync(localePath)) {
              this.addWatchFile(localePath)
              const localeJson = JSON.parse(readFileSync(localePath, 'utf8')) as Record<
                string,
                unknown
              >
              merged = mergeTranslationFallback(enJson, localeJson)
            } else {
              merged = enJson
            }
            entries[`../i18n/${locale}/${file}`] = merged
          }

          return `export default ${JSON.stringify(entries)}`
        }
      }
    ],
    server: {
      watch: {
        ignored: [
          '**/examples/**',
          '**/coverage/**',
          '**/backups/**',
          '**/.output/**',
          '**/.trigger/**',
          '**/.nuxt/**',
          '**/node_modules/**'
        ]
      }
    },
    optimizeDeps: {
      include: [
        '@internationalized/date',
        '@sentry/nuxt',
        '@vueuse/core',
        'chart.js',
        'chartjs-adapter-date-fns',
        'chartjs-plugin-annotation',
        'chartjs-plugin-datalabels',
        'date-fns',
        'date-fns-tz',
        'leaflet',
        'marked',
        'qrcode',
        'vue-chartjs',
        'vuedraggable',
        'zod'
      ]
    },
    vue: {
      template: {
        compilerOptions: {
          isCustomElement: (tag) => ['rapi-doc'].includes(tag)
        }
      }
    }
  },

  sentry: {
    enabled: sentryEnabled,
    org: process.env.SENTRY_ORG || 'watt-mind',
    project: process.env.SENTRY_PROJECT || 'coach-watts-web',
    authToken: process.env.SENTRY_AUTH_TOKEN,
    telemetry: false,
    // Only needed for tracing, and the server reports errors only.
    buildTimeInstrumentation: false,
    // Source maps and releases go to Sentry only when a token is set.
    ...(process.env.SENTRY_AUTH_TOKEN
      ? {}
      : {
          sourcemaps: { injectDebugIds: false },
          release: { create: false, finalize: false, inject: false }
        })
  },

  // SOURCEMAP=false is for throwaway builds (E2E): no client or server maps.
  sourcemap: {
    server: process.env.SOURCEMAP !== 'false',
    client: process.env.SOURCEMAP === 'false' ? false : 'hidden'
  },

  nuxtApiShield: {
    limit: {
      max: parseInt(process.env.WEBHOOK_RATE_LIMIT_MAX || '1000', 10),
      duration: parseInt(process.env.WEBHOOK_RATE_LIMIT_TTL || '60', 10),
      ban: 300
    },
    security: {
      trustXForwardedFor: true
    },
    routes: [
      '/api/integrations/withings/webhook',
      '/api/integrations/whoop/webhook',
      '/api/integrations/intervals/webhook',
      '/api/integrations/fitbit/webhook'
    ],
    retryAfterHeader: true
  }
})
