/** Mirrors the path map of the mobile app: docs/deep-links.md in watts-mobile. */
export const MOBILE_LINK_PATHS = ['/go', '/go/*']

const IOS_APP_ID = '42K8S6866N.com.coachwatts.app'
const ANDROID_PACKAGE = 'com.coachwatts.app'

/** SHA-256 of the app's signing certificates; public values, from App signing in the Play Console. */
const ANDROID_CERT_FINGERPRINTS = [
  // Google Play signs every install from the store with this one.
  '7D:C6:F2:4C:07:BA:82:DD:53:4B:31:D2:F9:38:EF:56:2C:24:23:97:61:E8:CA:93:FE:04:08:E0:E6:28:EC:68',
  // The upload key, for release builds installed directly.
  '2C:41:76:98:49:BC:44:42:11:61:72:65:A9:92:B3:74:42:8F:F2:1A:E7:69:58:C3:06:0F:3C:9B:3B:0B:D8:C6'
]

export function buildAppleAppSiteAssociation() {
  return {
    applinks: { apps: [], details: [{ appID: IOS_APP_ID, paths: MOBILE_LINK_PATHS }] }
  }
}

export function buildAndroidAssetLinks() {
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: ANDROID_PACKAGE,
        sha256_cert_fingerprints: ANDROID_CERT_FINGERPRINTS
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
