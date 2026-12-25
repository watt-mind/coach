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

  it('publishes the Android file only with fingerprints', () => {
    expect(buildAndroidAssetLinks('')).toBeNull()
    expect(buildAndroidAssetLinks('aa:bb, CC:DD,')?.[0]?.target.sha256_cert_fingerprints).toEqual([
      'AA:BB',
      'CC:DD'
    ])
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
