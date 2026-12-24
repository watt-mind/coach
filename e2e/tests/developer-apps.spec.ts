import { expect, test } from '../fixtures/test-fixtures.ts'
import { mintE2eAccessToken } from '../helpers/token.ts'
import { E2E_ATHLETE_EMAIL, E2E_MOBILE_CLIENT_ID } from '../seed.ts'

// Managing OAuth apps (create, secret rotation, delete) is a browser-session
// operation. An OAuth bearer token must never be able to mint or rotate app
// credentials, so the CRUD flow runs on a session and bearer access is asserted
// to be rejected.
test.describe('E2E Developer OAuth Apps Endpoints', () => {
  test('rejects OAuth bearer tokens', async ({ request }) => {
    const token = await mintE2eAccessToken(E2E_ATHLETE_EMAIL, E2E_MOBILE_CLIENT_ID)
    const headers = { Authorization: `Bearer ${token.access_token}` }

    const listRes = await request.get('/api/developer/apps', { headers })
    expect(listRes.status()).toBe(403)

    const createRes = await request.post('/api/developer/apps', {
      headers,
      data: {
        name: 'E2E Bearer Should Not Create',
        redirectUris: ['https://example.com/oauth/callback']
      }
    })
    expect(createRes.status()).toBe(403)
  })

  test('creates, lists, fetches secret, and deletes an OAuth application', async ({
    authedPage
  }) => {
    const { request } = authedPage

    // 1. List developer apps
    const listRes = await request.get('/api/developer/apps')
    expect(listRes.ok(), await listRes.text()).toBeTruthy()
    const apps = await listRes.json()
    expect(Array.isArray(apps)).toBeTruthy()

    // 2. Create developer app
    const createRes = await request.post('/api/developer/apps', {
      data: {
        name: 'E2E Test Companion App',
        description: 'Test OAuth integration app',
        redirectUris: ['https://example.com/oauth/callback']
      }
    })
    expect(createRes.ok()).toBeTruthy()
    const app = await createRes.json()
    expect(app.id).toBeTruthy()
    expect(app.name).toBe('E2E Test Companion App')

    // 3. Fetch single app details
    const getRes = await request.get(`/api/developer/apps/${app.id}`)
    expect(getRes.ok()).toBeTruthy()
    const fetchedApp = await getRes.json()
    expect(fetchedApp.id).toBe(app.id)

    // 4. Generate new client secret
    const secretRes = await request.post(`/api/developer/apps/${app.id}/secret`)
    expect(secretRes.ok()).toBeTruthy()
    const secretData = await secretRes.json()
    expect(secretData.clientSecret).toBeTruthy()

    // 5. Delete developer app
    const deleteRes = await request.delete(`/api/developer/apps/${app.id}`)
    expect(deleteRes.ok()).toBeTruthy()
  })
})
