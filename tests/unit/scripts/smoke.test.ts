import { describe, expect, it } from 'vitest'
import { assetsOf, checkSite, checkSitePatiently } from '../../../scripts/deploy/smoke'
import type { Answer } from '../../../scripts/deploy/smoke'

const HOST = 'example.com'
const PAGE =
  '<link rel="stylesheet" href="/_nuxt/entry.css"><script type="module" src="/_nuxt/app.js"></script><div id="__nuxt">'

function visitorAnswer(path: string): Answer {
  if (path.startsWith('/_nuxt/')) {
    return {
      status: 200,
      body: '',
      contentType: path.endsWith('.css') ? 'text/css' : 'text/javascript'
    }
  }
  if (path === '/api/auth/providers') {
    const callbackUrl = `https://${HOST}/api/auth/callback/google`
    return { status: 200, body: JSON.stringify({ google: { callbackUrl } }) }
  }
  if (path.startsWith('/api/')) return { status: 401, body: '' }
  return { status: 200, body: PAGE }
}

describe('the check of the public pages', () => {
  const problemsWith = async (path: string, answer: Answer) => {
    const { problems } = await checkSite(
      async (asked) => (asked === path ? answer : visitorAnswer(asked)),
      HOST
    )
    return [...problems.keys()]
  }

  it('finds missing scripts, open data and a sign-in that returns elsewhere', async () => {
    expect(await problemsWith('/none', { status: 500, body: '' })).toEqual([])
    expect(await problemsWith('/_nuxt/app.js', { status: 404, body: '' })).toEqual([
      'Scripts and styles'
    ])
    expect(
      await problemsWith('/_nuxt/app.js', { status: 200, body: '', contentType: 'text/html' })
    ).toEqual(['Scripts and styles'])
    expect(await problemsWith('/api/profile', { status: 200, body: '{}' })).toEqual([
      '/api/profile'
    ])
    const callbackUrl = 'http://localhost:3099/api/auth/callback/google'
    expect(
      await problemsWith('/api/auth/providers', {
        status: 200,
        body: JSON.stringify({ google: { callbackUrl } })
      })
    ).toEqual(['/api/auth/providers'])
  })

  it('reports only what is wrong every time', async () => {
    let asked = 0
    const { problems } = await checkSitePatiently(
      async (path) => {
        if (path === '/pricing') return { status: 500, body: '' }
        if (path === '/login' && asked++ === 0) return { status: 502, body: '' }
        return visitorAnswer(path)
      },
      HOST,
      0
    )
    expect([...problems.keys()]).toEqual(['/pricing'])
  })

  it('reads the scripts and styles that a page starts with', () => {
    expect(assetsOf(PAGE + PAGE)).toEqual(['/_nuxt/entry.css', '/_nuxt/app.js'])
  })
})
