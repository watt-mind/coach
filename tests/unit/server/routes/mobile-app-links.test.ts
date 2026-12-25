import { describe, expect, it } from 'vitest'
import {
  buildAndroidAssetLinks,
  buildAppleAppSiteAssociation,
  webPathForMobileLink
} from '../../../../server/utils/mobile-app-links'

describe('links that open the mobile app', () => {
  it('names the iOS app for /go links only', () => {
    expect(buildAppleAppSiteAssociation().applinks.details).toEqual([
      { appID: '42K8S6866N.com.coachwatts.app', paths: ['/go', '/go/*'] }
    ])
  })

  it('names the Android app with well-formed certificate fingerprints', () => {
    const target = buildAndroidAssetLinks()[0]!.target
    expect(target.package_name).toBe('com.coachwatts.app')
    expect(target.sha256_cert_fingerprints).toHaveLength(2)
    for (const fingerprint of target.sha256_cert_fingerprints) {
      expect(fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/)
    }
  })

  it.each([
    ['', '/dashboard'],
    ['today', '/dashboard'],
    ['activities/abc', '/workouts/abc'],
    ['planned/abc', '/workouts/planned/abc'],
    ['events', '/events'],
    ['events/abc', '/events/abc'],
    ['chat/room-1', '/chat'],
    ['paywall', '/pricing'],
    ['constructor/x', '/dashboard'],
    ['/evil.example', '/dashboard'],
    ['events/?next=//evil.example', '/events/%3Fnext%3D']
  ])('sends /go/%s to %s in a browser', (path, page) => {
    expect(webPathForMobileLink(path)).toBe(page)
  })
})
