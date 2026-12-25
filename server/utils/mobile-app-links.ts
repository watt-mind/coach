/** Mirrors the path map of the mobile app: docs/deep-links.md in watts-mobile. */
export const MOBILE_LINK_PATHS = ['/go', '/go/*']

const IOS_APP_ID = '42K8S6866N.com.coachwatts.app'
const ANDROID_PACKAGE = 'com.coachwatts.app'

export function buildAppleAppSiteAssociation() {
  return {
    applinks: { apps: [], details: [{ appID: IOS_APP_ID, paths: MOBILE_LINK_PATHS }] }
  }
}

/** Returns null while no certificate fingerprint is configured. */
export function buildAndroidAssetLinks(fingerprints: string) {
  const list = fingerprints
    .split(',')
    .map((value) => value.trim().toUpperCase())
    .filter(Boolean)
  if (list.length === 0) return null
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: ANDROID_PACKAGE,
        sha256_cert_fingerprints: list
      }
    }
  ]
}

const WEB_PAGES: Record<string, string> = {
  activities: '/activities',
  upcoming: '/activities',
  plan: '/plan',
  plans: '/plan',
  events: '/events',
  coach: '/chat',
  chat: '/chat',
  notifications: '/notifications',
  paywall: '/pricing',
  upgrade: '/pricing',
  log: '/nutrition'
}

const WEB_DETAIL_PAGES: Record<string, string> = {
  activities: '/workouts/',
  planned: '/workouts/planned/',
  events: '/events/',
  recommendations: '/recommendations/'
}

/** The web page for a /go link that opens in a browser, because the app isn't installed. */
export function webPathForMobileLink(path: string): string {
  const [section = '', id] = path.split('/').filter(Boolean)
  if (id && Object.hasOwn(WEB_DETAIL_PAGES, section)) {
    return WEB_DETAIL_PAGES[section] + encodeURIComponent(id)
  }
  return Object.hasOwn(WEB_PAGES, section) ? WEB_PAGES[section]! : '/dashboard'
}
